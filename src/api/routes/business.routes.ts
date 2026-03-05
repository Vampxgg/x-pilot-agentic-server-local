import type { FastifyInstance, FastifyRequest } from "fastify";
import { getTenantId, getUserId } from "../middleware/auth.js";
import { logger } from "../../utils/logger.js";
import {
  parseDocxTemplate,
  extractSkeleton,
  extractSkeletonFromMarkdown,
  skeletonToPromptText,
  type TemplateSkeleton,
} from "../../utils/template-parser.js";

const RESOURCE_AGENT = "teaching-resource-generator";
const MAX_TEMPLATE_CHARS = 50_000;

const ACCEPTED_MIME_TYPES = new Set([
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/msword",
]);

// ---------------------------------------------------------------------------
// Request / response types
// ---------------------------------------------------------------------------

interface KnowledgeReference {
  title?: string;
  url?: string;
  summary?: string;
  imageUrls?: string[];
}

interface TeachingResourceGenerateRequest {
  topic: string;
  extraPrompt?: string;
  template: {
    name?: string;
    type?: string;
    /** Rich HTML from the upload-template endpoint (preferred) */
    html?: string;
    /** Markdown fallback */
    markdown?: string;
    /** Plain-text fallback */
    plainText?: string;
  };
  knowledgeContext?: string;
  webSearchContext?: string;
  references?: KnowledgeReference[];
  options?: {
    language?: string;
    preserveTemplateNumbering?: boolean;
    requireImageSuggestions?: boolean;
  };
  threadId?: string;
  sessionId?: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function resolveTemplateContent(template: TeachingResourceGenerateRequest["template"]): {
  skeleton: TemplateSkeleton;
  rawContent: string;
  format: "html" | "markdown" | "plainText";
} {
  if (template.html) {
    return {
      skeleton: extractSkeleton(template.html),
      rawContent: template.html,
      format: "html",
    };
  }
  if (template.markdown) {
    return {
      skeleton: extractSkeletonFromMarkdown(template.markdown),
      rawContent: template.markdown,
      format: "markdown",
    };
  }
  return {
    skeleton: extractSkeletonFromMarkdown(template.plainText ?? ""),
    rawContent: template.plainText ?? "",
    format: "plainText",
  };
}

function trimForPrompt(content: string): { excerpt: string; truncated: boolean } {
  if (content.length <= MAX_TEMPLATE_CHARS) {
    return { excerpt: content, truncated: false };
  }
  const head = content.slice(0, Math.floor(MAX_TEMPLATE_CHARS * 0.8));
  const tail = content.slice(-Math.floor(MAX_TEMPLATE_CHARS * 0.2));
  return {
    excerpt: `${head}\n\n...（模板内容过长，已截断中间部分）...\n\n${tail}`,
    truncated: true,
  };
}

// ---------------------------------------------------------------------------
// Instruction builder — now skeleton-driven
// ---------------------------------------------------------------------------

function buildInstruction(
  request: TeachingResourceGenerateRequest,
  skeleton: TemplateSkeleton,
  templateExcerpt: string,
  templateTruncated: boolean,
  format: "html" | "markdown" | "plainText",
): string {
  const refs = request.references ?? [];
  const skeletonText = skeletonToPromptText(skeleton);

  const payload = {
    topic: request.topic,
    extraPrompt: request.extraPrompt ?? "",
    templateMeta: {
      name: request.template.name ?? "",
      type: request.template.type ?? "",
      format,
      truncated: templateTruncated,
      totalSections: skeleton.totalSections,
      totalTables: skeleton.totalTables,
      totalImages: skeleton.totalImages,
      hasMergedCells: skeleton.hasMergedCells,
      looksLikeFullTemplate: skeleton.looksLikeFullTemplate,
      looksLikeComplexTableTemplate: skeleton.looksLikeComplexTableTemplate,
    },
    options: {
      language: request.options?.language ?? "zh-CN",
      preserveTemplateNumbering: request.options?.preserveTemplateNumbering ?? true,
      requireImageSuggestions: request.options?.requireImageSuggestions ?? true,
    },
    knowledgeContext: request.knowledgeContext ?? "",
    webSearchContext: request.webSearchContext ?? "",
    references: refs,
  };

  const tableGuidance = skeleton.hasMergedCells
    ? `6) 模板含合并单元格的复杂表格。输出策略：\n` +
      `   a) 先尝试标准 Markdown 表格；\n` +
      `   b) 若合并单元格无法表达，拆为多个子表格并用文字说明关系；\n` +
      `   c) 最后手段：用缩进列表 + 表格说明代替。\n`
    : `6) 复杂表格：尽量输出 Markdown 表格；若无法完整表达，拆分为多个表格或"列表+表格说明"。\n`;

  return (
    `你是教学资源生成专家。请基于以下结构骨架和模板原文，逐章节生成最终 Markdown 文稿。\n\n` +
    `【核心规则】\n` +
    `1) 严格按照"模板结构骨架"的章节顺序、层级、编号风格生成，不得遗漏或重排章节。\n` +
    `2) 将主题替换为「${request.topic}」，内容保持教学可执行。\n` +
    `3) 每个章节的内容类型（text/table/image/list）必须与骨架一致。骨架标注有表格的章节必须输出表格，标注有图片的必须输出图片。\n` +
    `4) 优先使用已提供知识与 references；不足时调用 knowledge_search（source=hybrid）补充。\n` +
    `5) 图片：优先使用已有图片链接或调用 image_generate；无可用时输出占位 ![待补充: 描述](placeholder) 。\n` +
    tableGuidance +
    `7) 仅输出最终 Markdown 正文，不要输出解释或元数据。\n\n` +
    `【结构化输入(JSON)】\n${JSON.stringify(payload, null, 2)}\n\n` +
    `【模板结构骨架】\n${skeletonText}\n\n` +
    `【模板原文（${format}）】\n${templateExcerpt}`
  );
}

// ---------------------------------------------------------------------------
// Shared validation
// ---------------------------------------------------------------------------

function validateGenerateBody(body: TeachingResourceGenerateRequest | undefined): string | null {
  if (!body?.topic?.trim()) return "topic is required";
  if (!body.template || (!body.template.html && !body.template.markdown && !body.template.plainText)) {
    return "template.html, template.markdown, or template.plainText is required";
  }
  return null;
}

// ---------------------------------------------------------------------------
// Route registration
// ---------------------------------------------------------------------------

export function registerBusinessRoutes(app: FastifyInstance): void {

  // ---- Word template upload & conversion ----
  app.post(
    "/api/business/teaching-resource/upload-template",
    async (request: FastifyRequest, reply) => {
      const file = await request.file();
      if (!file) {
        return reply.code(400).send({ error: "No file uploaded" });
      }

      const mime = file.mimetype;
      const filename = file.filename ?? "";
      const isDocx = ACCEPTED_MIME_TYPES.has(mime) || filename.endsWith(".docx") || filename.endsWith(".doc");

      if (!isDocx) {
        return reply.code(400).send({ error: "Only .docx / .doc files are accepted" });
      }

      try {
        const chunks: Buffer[] = [];
        for await (const chunk of file.file) {
          chunks.push(chunk);
        }
        const buffer = Buffer.concat(chunks);
        const { html, skeleton, warnings } = await parseDocxTemplate(buffer);

        return {
          filename: file.filename,
          mimeType: mime,
          sizeBytes: buffer.length,
          html,
          skeleton,
          skeletonText: skeletonToPromptText(skeleton),
          warnings,
        };
      } catch (err) {
        logger.error(`Template upload conversion failed: ${err}`);
        return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  // ---- Synchronous generation ----
  app.post<{ Body: TeachingResourceGenerateRequest }>(
    "/api/business/teaching-resource/generate",
    async (request, reply) => {
      const tenantId = getTenantId(request);
      const userId = getUserId(request);
      const body = request.body;

      const validationError = validateGenerateBody(body);
      if (validationError) return reply.code(400).send({ error: validationError });

      const [{ agentRegistry }, { agentRuntime }] = await Promise.all([
        import("../../core/agent-registry.js"),
        import("../../core/agent-runtime.js"),
      ]);

      if (!agentRegistry.has(RESOURCE_AGENT)) {
        return reply.code(503).send({ error: `Required agent not found: ${RESOURCE_AGENT}` });
      }

      const { skeleton, rawContent, format } = resolveTemplateContent(body.template);
      const { excerpt, truncated } = trimForPrompt(rawContent);
      const instruction = buildInstruction(body, skeleton, excerpt, truncated, format);

      try {
        const result = await agentRuntime.invokeAgent(RESOURCE_AGENT, instruction, {
          tenantId,
          userId,
          threadId: body.threadId,
          sessionId: body.sessionId,
          context: {
            businessType: "teaching-resource-generation",
            topic: body.topic,
            templateName: body.template.name ?? null,
            templateType: body.template.type ?? null,
            skeleton: {
              totalSections: skeleton.totalSections,
              totalTables: skeleton.totalTables,
              totalImages: skeleton.totalImages,
              hasMergedCells: skeleton.hasMergedCells,
              looksLikeFullTemplate: skeleton.looksLikeFullTemplate,
            },
            knowledgeContextProvided: Boolean(body.knowledgeContext),
            webSearchContextProvided: Boolean(body.webSearchContext),
          },
        });

        const parsed = result as { output?: string; threadId?: string; taskResult?: unknown };

        return {
          agent: RESOURCE_AGENT,
          threadId: parsed.threadId ?? null,
          markdown: parsed.output ?? "",
          skeleton: {
            totalSections: skeleton.totalSections,
            totalTables: skeleton.totalTables,
            totalImages: skeleton.totalImages,
            hasMergedCells: skeleton.hasMergedCells,
          },
          templateTruncated: truncated,
          taskResult: parsed.taskResult ?? null,
        };
      } catch (err) {
        logger.error(`Teaching resource generation failed: ${err}`);
        return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  // ---- SSE streaming generation ----
  app.post<{ Body: TeachingResourceGenerateRequest }>(
    "/api/business/teaching-resource/generate-stream",
    async (request, reply) => {
      const tenantId = getTenantId(request);
      const userId = getUserId(request);
      const body = request.body;

      const validationError = validateGenerateBody(body);
      if (validationError) return reply.code(400).send({ error: validationError });

      const [{ agentRegistry }, { agentRuntime }] = await Promise.all([
        import("../../core/agent-registry.js"),
        import("../../core/agent-runtime.js"),
      ]);

      if (!agentRegistry.has(RESOURCE_AGENT)) {
        return reply.code(503).send({ error: `Required agent not found: ${RESOURCE_AGENT}` });
      }

      const { skeleton, rawContent, format } = resolveTemplateContent(body.template);
      const { excerpt, truncated } = trimForPrompt(rawContent);
      const instruction = buildInstruction(body, skeleton, excerpt, truncated, format);

      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });

      try {
        const stream = agentRuntime.streamAgent(RESOURCE_AGENT, instruction, {
          tenantId,
          userId,
          threadId: body.threadId,
          sessionId: body.sessionId,
          context: {
            businessType: "teaching-resource-generation",
            topic: body.topic,
            templateName: body.template.name ?? null,
            templateType: body.template.type ?? null,
          },
        });

        for await (const event of stream) {
          reply.raw.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logger.error(`Teaching resource stream failed: ${message}`);
        reply.raw.write(`event: error\ndata: ${JSON.stringify({ type: "error", data: { message }, timestamp: new Date().toISOString() })}\n\n`);
      } finally {
        reply.raw.end();
      }
    },
  );
}
