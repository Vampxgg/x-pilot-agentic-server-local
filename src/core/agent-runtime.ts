import { MemorySaver } from "@langchain/langgraph";
import { HumanMessage } from "@langchain/core/messages";
import type { StructuredToolInterface } from "@langchain/core/tools";
import { randomUUID } from "node:crypto";
import type { AgentDefinition, AgentInvokeResponse, TaskResult, AgentStreamEvent } from "./types.js";
import { buildAgentGraph, buildSystemPrompt, type AgentGraphState } from "./agent-graph.js";
import { parseAgentOutput } from "./output-parser.js";
import { getModelForAgent } from "../llm/model-router.js";
import { toolRegistry } from "../tools/tool-registry.js";
import { subAgentManager } from "./sub-agent-manager.js";
import { taskExecutor } from "./task-executor.js";
import { MemoryManager } from "../memory/memory-manager.js";
import { SkillCrystallizer } from "../evolution/skill-crystallizer.js";
import { workspaceManager } from "./workspace.js";
import { eventBus } from "./event-bus.js";
import { createSpawnParallelTool } from "../tools/built-in/spawn-parallel.js";
import { createWorkspaceWriteTool, createWorkspaceReadTool, createWorkspaceListTool } from "../tools/built-in/workspace.js";
import { createEventEmitTool } from "../tools/built-in/event-emit.js";
import { createImageGenerateTool } from "../tools/built-in/image-generate.js";
import { logger } from "../utils/logger.js";
import { getConfig } from "../utils/config.js";

export interface InvokeOptions {
  threadId?: string;
  sessionId?: string;
  context?: Record<string, unknown>;
  tenantId: string;
  userId?: string;
}

function createCheckpointer() {
  const config = getConfig();
  if (config.memory.store === "postgres") {
    logger.warn("PostgreSQL checkpointer not yet installed. Using MemorySaver. Install @langchain/langgraph-checkpoint-postgres for production.");
  }
  return new MemorySaver();
}

export class AgentRuntime {
  private checkpointer = createCheckpointer();
  private memoryManager: MemoryManager;
  private skillCrystallizer: SkillCrystallizer;

  constructor() {
    const defaults = getConfig().agents.defaults;
    const model = getModelForAgent({
      model: defaults.workerModel ?? defaults.model,
      maxConcurrency: 5,
      allowedTools: [],
      heartbeat: { enabled: false, intervalMs: 0 },
      evolution: { enabled: false, requireApproval: false },
      timeout: 60_000,
    });
    this.memoryManager = new MemoryManager(model);
    this.skillCrystallizer = new SkillCrystallizer(model);

    subAgentManager.setInvoker(
      (agentName, input, opts) => this.invokeAgent(agentName, input, {
        tenantId: opts?.tenantId ?? "default",
        sessionId: opts?.sessionId,
        context: opts?.context,
      }),
    );

    // Registry reference is cached after first resolution to avoid circular import
    let registryCache: typeof import("./agent-registry.js") | null = null;
    subAgentManager.setAgentDefResolver((name) => {
      if (!registryCache) return undefined;
      return registryCache.agentRegistry.get(name);
    });
    import("./agent-registry.js").then((mod) => { registryCache = mod; });
  }

  private getToolsForAgent(agentDef: AgentDefinition, threadId: string, tenantId: string, userId: string, sessionId?: string): StructuredToolInterface[] {
    const allowedTools = agentDef.config.allowedTools;
    const baseTools = toolRegistry.getByNames(allowedTools);

    const dynamicToolNames = new Set([
      "spawn_sub_agent", "spawn_parallel_agents",
      "workspace_write", "workspace_read", "workspace_list",
      "emit_event", "image_generate",
    ]);
    const filtered = baseTools.filter((t) => !dynamicToolNames.has(t.name));

    filtered.push(subAgentManager.createSubAgentTool(threadId, tenantId, sessionId));
    filtered.push(createSpawnParallelTool(threadId, tenantId, sessionId));

    if (allowedTools.includes("image_generate") || allowedTools.includes("*")) {
      filtered.push(createImageGenerateTool(tenantId, userId, sessionId));
    }

    if (sessionId) {
      filtered.push(createWorkspaceWriteTool(tenantId, userId, sessionId, agentDef.name));
      filtered.push(createWorkspaceReadTool(tenantId, userId, sessionId));
      filtered.push(createWorkspaceListTool(tenantId, userId, sessionId));
      filtered.push(createEventEmitTool(sessionId, agentDef.name));
    }

    return filtered;
  }

  private buildGraph(agentDef: AgentDefinition, threadId: string, tenantId: string, userId: string, sessionId?: string) {
    const model = getModelForAgent(agentDef.config);
    const tools = this.getToolsForAgent(agentDef, threadId, tenantId, userId, sessionId);
    const graph = buildAgentGraph(agentDef, model, tools);
    return graph.compile({ checkpointer: this.checkpointer });
  }

  async invokeAgent(
    agentName: string,
    input: string,
    options: InvokeOptions,
  ): Promise<unknown> {
    const { agentRegistry } = await import("./agent-registry.js");
    const agentDef = agentRegistry.get(agentName);
    if (!agentDef) throw new Error(`Agent not found: ${agentName}`);

    // Pipeline branch: deterministic multi-agent orchestration
    if (agentDef.config.pipeline) {
      const { PipelineExecutor } = await import("./pipeline-executor.js");
      const executor = new PipelineExecutor(this);
      return executor.execute(agentDef, input, options);
    }

    const tenantId = options.tenantId;
    const userId = options.userId ?? "default";
    const tid = options.threadId ?? randomUUID();
    const sessionId = options.sessionId;
    const context = options.context;

    if (sessionId) {
      await workspaceManager.ensureExists(tenantId, userId, sessionId);
      eventBus.emitAgentStarted(agentName, sessionId);
    }

    const compiled = this.buildGraph(agentDef, tid, tenantId, userId, sessionId);

    const longTermMemory = await this.memoryManager.loadLongTermMemory(tenantId, agentName);
    const taskContext = context ? JSON.stringify(context, null, 2) : undefined;
    const systemPrompt = buildSystemPrompt(agentDef, longTermMemory, taskContext, sessionId);

    logger.info(`Invoking agent: ${agentName} tenant=${tenantId} user=${userId} thread=${tid} session=${sessionId ?? "none"}`);

    const result = await compiled.invoke(
      {
        messages: [new HumanMessage(input)],
        agentName,
        tenantId,
        sessionId: sessionId ?? "",
        taskContext: taskContext ?? "",
        systemPrompt,
        longTermMemory,
      } as Record<string, unknown>,
      { configurable: { thread_id: tid } },
    );

    await this.memoryManager.logDaily(tenantId, agentName, `Task completed. Input: ${input.slice(0, 200)}`);

    const state = result as AgentGraphState;

    if (state.reflections?.length > 0) {
      const lastReflection = state.reflections[state.reflections.length - 1]!;
      if (lastReflection.confidence >= 0.6 && lastReflection.lessonsLearned.length > 0) {
        const lessonText = lastReflection.lessonsLearned.map((l) => `- ${l}`).join("\n");
        await this.memoryManager.appendLesson(tenantId, agentName, lessonText);
      }
    }

    if (state.toolCalls?.length > 0) {
      this.skillCrystallizer.recordPattern(tenantId, agentName, state.toolCalls);
      try {
        const newSkill = await this.skillCrystallizer.trycrystallize(tenantId, agentDef);
        if (newSkill) {
          logger.info(`Skill crystallized for tenant=${tenantId} agent=${agentName}: ${newSkill.name}`);
        }
      } catch (err) {
        logger.warn(`Skill crystallization failed for ${agentName}: ${err}`);
      }
    }

    const lastAiMessage = [...state.messages].reverse().find((m) => m._getType() === "ai");
    const rawOutput = lastAiMessage
      ? typeof lastAiMessage.content === "string"
        ? lastAiMessage.content
        : JSON.stringify(lastAiMessage.content)
      : "No output generated.";

    // Apply output format parsing based on agent config
    const { parsed, warnings } = parseAgentOutput(rawOutput, agentDef.config.outputFormat);
    if (warnings.length > 0) {
      logger.warn(`[${agentName}] Output parsing warnings: ${warnings.join("; ")}`);
    }

    const output = typeof parsed === "string" ? parsed : JSON.stringify(parsed);

    const response: AgentInvokeResponse = {
      threadId: tid,
      output,
      taskResult: {
        success: state.done,
        output: parsed,
        duration: 0,
        toolCalls: state.toolCalls ?? [],
        subAgentResults: state.subAgentResults ?? [],
      },
    };

    if (sessionId) {
      eventBus.emitTaskComplete(agentName, sessionId, { output: output.slice(0, 500) });
    }

    return response;
  }

  async invokeAgentAsync(
    agentName: string,
    input: string,
    options: InvokeOptions & { webhookUrl?: string },
  ): Promise<{ taskId: string; sessionId: string; status: string }> {
    const tenantId = options.tenantId;
    const userId = options.userId ?? "default";
    const sessionId = options.sessionId ?? await workspaceManager.create(tenantId, userId);

    const task = await taskExecutor.submit(
      agentName,
      input,
      async () => {
        const result = await this.invokeAgent(agentName, input, { ...options, sessionId });

        if (options.webhookUrl) {
          try {
            await fetch(options.webhookUrl, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ taskId: task.id, tenantId, sessionId, result }),
            });
          } catch (err) {
            logger.error(`Webhook delivery failed: ${err}`);
          }
        }

        return result;
      },
    );

    return { taskId: task.id, sessionId, status: "pending" };
  }

  async *streamAgent(
    agentName: string,
    input: string,
    options: InvokeOptions,
  ): AsyncGenerator<AgentStreamEvent> {
    const { agentRegistry } = await import("./agent-registry.js");
    const agentDef = agentRegistry.get(agentName);
    if (!agentDef) throw new Error(`Agent not found: ${agentName}`);

    const tenantId = options.tenantId;
    const userId = options.userId ?? "default";
    const tid = options.threadId ?? randomUUID();
    const sessionId = options.sessionId;
    const context = options.context;

    if (sessionId) {
      await workspaceManager.ensureExists(tenantId, userId, sessionId);
    }

    const compiled = this.buildGraph(agentDef, tid, tenantId, userId, sessionId);

    const longTermMemory = await this.memoryManager.loadLongTermMemory(tenantId, agentName);
    const taskContext = context ? JSON.stringify(context, null, 2) : undefined;
    const systemPrompt = buildSystemPrompt(agentDef, longTermMemory, taskContext, sessionId);

    const stream = await compiled.stream(
      {
        messages: [new HumanMessage(input)],
        agentName,
        tenantId,
        sessionId: sessionId ?? "",
        taskContext: taskContext ?? "",
        systemPrompt,
        longTermMemory,
      } as Record<string, unknown>,
      { configurable: { thread_id: tid }, streamMode: "updates" },
    );

    for await (const event of stream) {
      for (const [nodeName, nodeOutput] of Object.entries(event)) {
        const output = nodeOutput as Partial<AgentGraphState>;

        if (nodeName === "think" && output.messages) {
          for (const msg of output.messages) {
            if (msg._getType() === "ai") {
              const content = typeof msg.content === "string" ? msg.content : JSON.stringify(msg.content);
              if (content) {
                yield { type: "token", data: { content, node: nodeName }, timestamp: new Date().toISOString() };
              }
            }
          }
        }

        if (nodeName === "act" && output.toolCalls) {
          for (const tc of output.toolCalls) {
            yield { type: tc.success ? "tool_result" : "error", data: tc, timestamp: new Date().toISOString() };
          }
        }

        if (nodeName === "reflect" && output.reflections) {
          for (const r of output.reflections) {
            yield { type: "reflection", data: r, timestamp: new Date().toISOString() };
          }
        }
      }
    }

    yield { type: "done", data: { threadId: tid, sessionId }, timestamp: new Date().toISOString() };
  }

  getMemoryManager(): MemoryManager {
    return this.memoryManager;
  }
}

export const agentRuntime = new AgentRuntime();
