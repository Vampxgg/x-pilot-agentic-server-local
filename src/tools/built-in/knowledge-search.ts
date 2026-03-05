import { tool } from "@langchain/core/tools";
import { z } from "zod";

const MAX_BODY_LEN = 40_000;

function safeParseHeaders(raw?: string): Record<string, string> | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as Record<string, string>;
    return parsed;
  } catch {
    return undefined;
  }
}

export const knowledgeSearchTool = tool(
  async ({ query, source, topK, filters, endpoint, headers, timeout }) => {
    const apiUrl = endpoint ?? process.env.KNOWLEDGE_SEARCH_API_URL;
    if (!apiUrl) {
      return JSON.stringify({
        success: false,
        error: "KNOWLEDGE_SEARCH_API_URL is not configured",
        hint: "Set env KNOWLEDGE_SEARCH_API_URL or pass endpoint argument.",
      });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout ?? 20_000);

    try {
      const authKey = process.env.KNOWLEDGE_SEARCH_API_KEY;
      const requestHeaders: Record<string, string> = {
        "Content-Type": "application/json",
        ...(safeParseHeaders(headers) ?? {}),
      };

      if (authKey && !requestHeaders.Authorization) {
        requestHeaders.Authorization = `Bearer ${authKey}`;
      }

      const response = await fetch(apiUrl, {
        method: "POST",
        headers: requestHeaders,
        body: JSON.stringify({ query, source: source ?? "hybrid", topK: topK ?? 8, filters: filters ?? {} }),
        signal: controller.signal,
      });

      const bodyText = await response.text();
      const truncated = bodyText.slice(0, MAX_BODY_LEN);

      let body: unknown = truncated;
      try {
        body = JSON.parse(truncated);
      } catch {
        body = truncated;
      }

      return JSON.stringify({
        success: response.ok,
        status: response.status,
        statusText: response.statusText,
        data: body,
      });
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
    name: "knowledge_search",
    description: "Search from knowledge base and/or web via configured retrieval API.",
    schema: z.object({
      query: z.string().min(1).describe("Search query, usually topic + key tasks + constraints"),
      source: z.enum(["knowledge", "web", "hybrid"]).optional().describe("Retrieval source"),
      topK: z.number().int().min(1).max(20).optional().describe("Number of results"),
      filters: z.record(z.unknown()).optional().describe("Optional retrieval filters"),
      endpoint: z.string().url().optional().describe("Optional override API endpoint"),
      headers: z.string().optional().describe("Optional extra headers JSON string"),
      timeout: z.number().int().min(1000).max(60000).optional().describe("Request timeout in ms"),
    }),
  },
);
