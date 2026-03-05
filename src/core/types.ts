import type { BaseMessage } from "@langchain/core/messages";
import type { StructuredToolInterface } from "@langchain/core/tools";
import type { Runnable } from "@langchain/core/runnables";

// ---------------------------------------------------------------------------
// Agent Definition (loaded from agent folder)
// ---------------------------------------------------------------------------

export interface AgentPromptFiles {
  identity?: string;
  soul?: string;
  mission?: string;
  tools?: string;
  bootstrap?: string;
  heartbeat?: string;
  [key: string]: string | undefined;
}

export interface OutputFormatConfig {
  type: "text" | "json" | "code";
  schema?: Record<string, unknown>;
  codeLanguage?: string;
}

export interface RetryConfig {
  maxAttempts: number;
  backoffMs: number;
}

export interface PipelineStep {
  name: string;
  agent: string;
  parallel?: boolean;
  fanOutFrom?: string;
  dependsOn?: string[];
  inputMapping?: Record<string, string>;
  optional?: boolean;
  retry?: RetryConfig;
}

export interface PipelineConfig {
  steps: PipelineStep[];
}

export interface AgentConfig {
  model: string;
  workerModel?: string;
  fallbackModels?: string[];
  maxConcurrency: number;
  allowedTools: string[];
  heartbeat: {
    enabled: boolean;
    intervalMs: number;
  };
  evolution: {
    enabled: boolean;
    requireApproval: boolean;
  };
  timeout: number;
  metadata?: Record<string, unknown>;
  outputFormat?: OutputFormatConfig;
  retry?: RetryConfig;
  pipeline?: PipelineConfig;
}

export interface AgentDefinition {
  name: string;
  folderPath: string;
  prompts: AgentPromptFiles;
  config: AgentConfig;
  skills: SkillDefinition[];
  memoryPath: string;
}

// ---------------------------------------------------------------------------
// Agent Runtime State (flows through LangGraph)
// ---------------------------------------------------------------------------

export interface WorkingMemory {
  facts: string[];
  context: string;
  shortTermLog: MemoryEntry[];
}

export interface MemoryEntry {
  timestamp: string;
  type: "observation" | "action" | "reflection" | "tool_result" | "error";
  content: string;
  metadata?: Record<string, unknown>;
}

export interface Reflection {
  timestamp: string;
  summary: string;
  lessonsLearned: string[];
  suggestedImprovements: string[];
  confidence: number;
}

export interface TaskResult {
  success: boolean;
  output: unknown;
  error?: string;
  duration: number;
  toolCalls: ToolCallRecord[];
  subAgentResults: SubAgentResult[];
}

export interface ToolCallRecord {
  toolName: string;
  input: unknown;
  output: unknown;
  duration: number;
  success: boolean;
  error?: string;
}

export interface SubAgentResult {
  agentName: string;
  taskId: string;
  instruction: string;
  result: unknown;
  success: boolean;
  duration: number;
}

// ---------------------------------------------------------------------------
// Sub-Agent Spawning
// ---------------------------------------------------------------------------

export interface SpawnSubAgentOptions {
  parentId: string;
  agentName: string;
  instruction: string;
  model?: string;
  timeout?: number;
  onComplete?: "notify" | "aggregate" | "silent";
  metadata?: Record<string, unknown>;
  context?: Record<string, unknown>;
  sessionId?: string;
  tenantId?: string;
}

export type TaskStatus = "pending" | "running" | "completed" | "failed" | "cancelled";

export interface TaskRecord {
  id: string;
  agentName: string;
  parentTaskId?: string;
  tenantId?: string;
  instruction: string;
  status: TaskStatus;
  result?: unknown;
  error?: string;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
}

// ---------------------------------------------------------------------------
// Tool System
// ---------------------------------------------------------------------------

export interface ToolDefinition {
  name: string;
  description: string;
  tool: StructuredToolInterface;
}

// ---------------------------------------------------------------------------
// Skill System
// ---------------------------------------------------------------------------

export interface SkillDefinition {
  name: string;
  description: string;
  content: string;
  filePath: string;
}

// ---------------------------------------------------------------------------
// Memory Store Interface
// ---------------------------------------------------------------------------

export interface MemoryStore {
  read(tenantId: string, agentName: string, key: string): Promise<string | null>;
  write(tenantId: string, agentName: string, key: string, content: string): Promise<void>;
  append(tenantId: string, agentName: string, key: string, content: string): Promise<void>;
  list(tenantId: string, agentName: string): Promise<string[]>;
  search(tenantId: string, agentName: string, query: string): Promise<MemorySearchResult[]>;
}

export interface MemorySearchResult {
  key: string;
  content: string;
  score: number;
}

// ---------------------------------------------------------------------------
// Evolution System
// ---------------------------------------------------------------------------

export interface EvolutionProposal {
  id: string;
  tenantId: string;
  agentName: string;
  timestamp: string;
  type: "soul_update" | "new_skill" | "config_change" | "workflow_adjustment";
  description: string;
  diff: string;
  status: "pending" | "approved" | "rejected" | "applied";
  confidence: number;
}

// ---------------------------------------------------------------------------
// LLM Provider
// ---------------------------------------------------------------------------

export interface LLMProviderConfig {
  provider: string;
  model: string;
  apiKey?: string;
  baseUrl?: string;
  temperature?: number;
  maxTokens?: number;
}

export interface ModelRouterConfig {
  providers: Record<string, {
    apiKey: string;
    baseUrl?: string;
  }>;
}

// ---------------------------------------------------------------------------
// Server Config
// ---------------------------------------------------------------------------

export interface AppConfig {
  server: {
    port: number;
    host: string;
  };
  agents: {
    baseDir: string;
    defaults: Omit<AgentConfig, "allowedTools"> & { allowedTools?: string[] };
  };
  memory: {
    store: "file" | "postgres";
    consolidation: {
      enabled: boolean;
      intervalMs: number;
    };
  };
  llm: {
    retry: {
      maxRetries: number;
    };
    providers: ModelRouterConfig["providers"];
  };
}

// ---------------------------------------------------------------------------
// API Types
// ---------------------------------------------------------------------------

export interface AgentInvokeRequest {
  input: string;
  threadId?: string;
  sessionId?: string;
  context?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  tenantId?: string;
}

export interface AgentInvokeAsyncRequest extends AgentInvokeRequest {
  webhookUrl?: string;
}

export interface AgentInvokeResponse {
  threadId: string;
  output: string;
  taskResult: TaskResult;
}

export interface AgentCreateRequest {
  name: string;
  identity?: string;
  soul?: string;
  mission?: string;
  config?: Partial<AgentConfig>;
}

export interface AgentStreamEvent {
  type: "token" | "tool_call" | "tool_result" | "sub_agent_spawn" | "sub_agent_complete" | "reflection" | "done" | "error";
  data: unknown;
  timestamp: string;
}
