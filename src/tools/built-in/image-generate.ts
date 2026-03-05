import { tool } from "@langchain/core/tools";
import type { StructuredToolInterface } from "@langchain/core/tools";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { writeFile, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";

const DEFAULT_IMAGE_MODEL = "google/gemini-3-pro-image-preview";
const OPENROUTER_CHAT_URL = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_DATA_DIR = resolve(process.cwd(), "data");

function useChatCompletionsMode(model: string): boolean {
  return /gemini/i.test(model);
}

function resolveImageDir(tenantId: string, userId: string, sessionId?: string): string {
  if (sessionId) {
    return join(DEFAULT_DATA_DIR, "tenants", tenantId, "users", userId, "workspaces", sessionId, "images");
  }
  return join(DEFAULT_DATA_DIR, "tenants", tenantId, "users", userId, "artifacts", "images");
}

async function saveBase64Image(dataUrl: string, outputDir: string): Promise<{ filePath: string; fileName: string }> {
  const match = dataUrl.match(/^data:image\/([^;]+);base64,(.+)$/s);
  if (!match) throw new Error("Invalid base64 data URL format");

  const ext = match[1] === "jpeg" ? "jpg" : match[1].split("+")[0];
  const base64Data = match[2];
  const fileName = `${Date.now()}-${randomUUID().slice(0, 8)}.${ext}`;

  await mkdir(outputDir, { recursive: true });
  const filePath = join(outputDir, fileName);
  await writeFile(filePath, Buffer.from(base64Data, "base64"));

  return { filePath, fileName };
}

function buildImageUrl(fileName: string, tenantId: string, userId: string, sessionId?: string): string {
  const serveBaseUrl = process.env.IMAGE_SERVE_BASE_URL;
  if (serveBaseUrl) {
    const subPath = sessionId
      ? `tenants/${tenantId}/users/${userId}/workspaces/${sessionId}/images/${fileName}`
      : `tenants/${tenantId}/users/${userId}/artifacts/images/${fileName}`;
    return `${serveBaseUrl.replace(/\/$/, "")}/${subPath}`;
  }
  const dir = resolveImageDir(tenantId, userId, sessionId);
  return join(dir, fileName);
}

// ---------------------------------------------------------------------------
// Factory — creates a session-aware image_generate tool
// ---------------------------------------------------------------------------

export function createImageGenerateTool(tenantId: string, userId: string, sessionId?: string): StructuredToolInterface {
  return tool(
    async ({ prompt, timeout }) => {
      const resolvedModel = process.env.IMAGE_GENERATE_MODEL ?? DEFAULT_IMAGE_MODEL;
      const timeoutMs = timeout ?? 90_000;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        if (useChatCompletionsMode(resolvedModel)) {
          return await generateViaChatCompletions(resolvedModel, prompt, tenantId, userId, sessionId, controller.signal);
        }
        return await generateViaDallE(resolvedModel, prompt, tenantId, userId, sessionId, controller.signal);
      } catch (err) {
        return JSON.stringify({
          success: false,
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        clearTimeout(timer);
      }
    },
    {
      name: "image_generate",
      description:
        "Generate an image via AI (Gemini on OpenRouter or DALL-E compatible API). " +
        "Images are automatically saved to the session workspace. " +
        "Returns a file path and ready-to-use Markdown image tag. " +
        "Use when knowledge base and web searches yield no suitable image for a section.",
      schema: z.object({
        prompt: z.string().min(1).describe("Descriptive prompt for the image, in English preferred for best results"),
        timeout: z.number().int().min(5000).max(180_000).optional().describe("Request timeout in ms (default 90s)"),
      }),
    },
  );
}

// Backwards-compatible static export for tool registry (placeholder only)
export const imageGenerateTool = createImageGenerateTool("default", "default");

// ---------------------------------------------------------------------------
// Gemini via OpenRouter Chat Completions
// ---------------------------------------------------------------------------

interface OpenRouterChatResponse {
  choices?: Array<{
    message?: {
      content?: string;
      images?: Array<{ image_url?: { url?: string } }>;
    };
  }>;
  error?: { message?: string };
}

async function generateViaChatCompletions(
  model: string,
  prompt: string,
  tenantId: string,
  userId: string,
  sessionId: string | undefined,
  signal: AbortSignal,
): Promise<string> {
  const apiKey = process.env.IMAGE_GENERATE_API_KEY ?? process.env.OPENROUTER_API_KEY;

  if (!apiKey) {
    return JSON.stringify({
      success: false,
      error: "OPENROUTER_API_KEY is not configured for Gemini image generation",
    });
  }

  const response = await fetch(OPENROUTER_CHAT_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: prompt }],
      modalities: ["image", "text"],
    }),
    signal,
  });

  const body = (await response.json()) as OpenRouterChatResponse;

  if (!response.ok) {
    return JSON.stringify({
      success: false,
      status: response.status,
      error: body.error?.message ?? response.statusText,
    });
  }

  const choice = body.choices?.[0]?.message;
  const imageDataUrl = choice?.images?.[0]?.image_url?.url;

  if (!imageDataUrl) {
    return JSON.stringify({
      success: false,
      error: "No image returned in Gemini response",
      textResponse: choice?.content ?? null,
    });
  }

  const outputDir = resolveImageDir(tenantId, userId, sessionId);
  const { filePath, fileName } = await saveBase64Image(imageDataUrl, outputDir);
  const imageUrl = buildImageUrl(fileName, tenantId, userId, sessionId);

  return JSON.stringify({
    success: true,
    imageUrl,
    filePath,
    fileName,
    textResponse: choice?.content ?? null,
    markdownImage: `![${prompt.slice(0, 60)}](${imageUrl})`,
  });
}

// ---------------------------------------------------------------------------
// DALL-E / OpenAI Images Generations (legacy)
// ---------------------------------------------------------------------------

interface DallEResponse {
  data?: Array<{ url?: string; revised_prompt?: string }>;
  error?: { message?: string };
}

async function generateViaDallE(
  model: string,
  prompt: string,
  tenantId: string,
  userId: string,
  sessionId: string | undefined,
  signal: AbortSignal,
): Promise<string> {
  const apiUrl = process.env.IMAGE_GENERATE_API_URL ?? "https://api.openai.com/v1/images/generations";
  const apiKey = process.env.IMAGE_GENERATE_API_KEY ?? process.env.OPENAI_API_KEY;

  if (!apiKey) {
    return JSON.stringify({
      success: false,
      error: "IMAGE_GENERATE_API_KEY / OPENAI_API_KEY is not configured",
    });
  }

  const response = await fetch(apiUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      prompt,
      n: 1,
      size: "1024x1024",
      style: "natural",
      response_format: "url",
    }),
    signal,
  });

  const body = (await response.json()) as DallEResponse;

  if (!response.ok) {
    return JSON.stringify({
      success: false,
      status: response.status,
      error: body.error?.message ?? response.statusText,
    });
  }

  const imageUrl = body.data?.[0]?.url;
  const revisedPrompt = body.data?.[0]?.revised_prompt;

  if (imageUrl) {
    // DALL-E returns a URL; download and save locally for consistency
    try {
      const imgResp = await fetch(imageUrl);
      const arrayBuf = await imgResp.arrayBuffer();
      const outputDir = resolveImageDir(tenantId, userId, sessionId);
      const fileName = `${Date.now()}-${randomUUID().slice(0, 8)}.png`;
      await mkdir(outputDir, { recursive: true });
      const filePath = join(outputDir, fileName);
      await writeFile(filePath, Buffer.from(arrayBuf));
      const localUrl = buildImageUrl(fileName, tenantId, userId, sessionId);

      return JSON.stringify({
        success: true,
        imageUrl: localUrl,
        filePath,
        fileName,
        revisedPrompt: revisedPrompt ?? null,
        markdownImage: `![${prompt.slice(0, 60)}](${localUrl})`,
      });
    } catch {
      // Fallback: return remote URL
    }
  }

  return JSON.stringify({
    success: true,
    imageUrl: imageUrl ?? null,
    revisedPrompt: revisedPrompt ?? null,
    markdownImage: imageUrl ? `![${prompt.slice(0, 60)}](${imageUrl})` : null,
  });
}
