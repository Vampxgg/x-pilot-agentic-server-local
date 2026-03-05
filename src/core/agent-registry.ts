import { resolve, join } from "node:path";
import { cp, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import type { AgentDefinition, AgentCreateRequest, AgentConfig } from "./types.js";
import { loadAgent, discoverAgents } from "./agent-loader.js";
import { toolRegistry } from "../tools/tool-registry.js";
import { skillRegistry } from "../skills/skill-registry.js";
import { loadSkillsFromDir } from "../skills/skill-loader.js";
import { getConfig } from "../utils/config.js";
import { logger } from "../utils/logger.js";

import { codeExecutorTool } from "../tools/built-in/code-executor.js";
import { httpRequestTool } from "../tools/built-in/http-request.js";
import { fileReadTool, fileWriteTool, fileListTool } from "../tools/built-in/file-ops.js";
import { shellTool } from "../tools/built-in/shell.js";
import { subAgentTool } from "../tools/built-in/sub-agent.js";
import { createAgentTool } from "../tools/built-in/create-agent.js";
import { knowledgeSearchTool } from "../tools/built-in/knowledge-search.js";
import { imageGenerateTool } from "../tools/built-in/image-generate.js";

import { selfReflectSkill } from "../skills/built-in/self-reflect.js";
import { selfEvolveSkill } from "../skills/built-in/self-evolve.js";
import { memorySearchSkill } from "../skills/built-in/memory-search.js";
import { writeFile } from "node:fs/promises";

class AgentRegistry {
  private agents = new Map<string, AgentDefinition>();

  async initialize(): Promise<void> {
    this.registerBuiltInTools();
    this.registerBuiltInSkills();

    const config = getConfig();
    const baseDir = resolve(config.agents.baseDir);
    const agentFolders = await discoverAgents(baseDir);

    for (const folder of agentFolders) {
      try {
        const agentDef = await loadAgent(folder);

        // Merge agent-local skills into the definition
        const localSkills = await loadSkillsFromDir(join(folder, "skills"));
        agentDef.skills = [...agentDef.skills, ...localSkills];

        this.agents.set(agentDef.name, agentDef);
        logger.info(`Agent registered: ${agentDef.name}`);
      } catch (err) {
        logger.error(`Failed to load agent from ${folder}: ${err}`);
      }
    }

    logger.info(`Agent registry initialized: ${this.agents.size} agent(s) loaded`);
  }

  private registerBuiltInTools(): void {
    toolRegistry.register({ name: "code_executor", description: "Execute code", tool: codeExecutorTool });
    toolRegistry.register({ name: "http_request", description: "HTTP requests", tool: httpRequestTool });
    toolRegistry.register({ name: "file_read", description: "Read files", tool: fileReadTool });
    toolRegistry.register({ name: "file_write", description: "Write files", tool: fileWriteTool });
    toolRegistry.register({ name: "file_list", description: "List directory", tool: fileListTool });
    toolRegistry.register({ name: "shell", description: "Shell commands", tool: shellTool });
    toolRegistry.register({ name: "spawn_sub_agent", description: "Spawn sub-agent", tool: subAgentTool });
    toolRegistry.register({ name: "create_agent", description: "Create new agent at runtime", tool: createAgentTool });
    toolRegistry.register({ name: "knowledge_search", description: "Search knowledge base and web", tool: knowledgeSearchTool });
    toolRegistry.register({ name: "image_generate", description: "Generate images via AI", tool: imageGenerateTool });
    logger.info(`Built-in tools registered: ${toolRegistry.listNames().join(", ")}`);
  }

  private registerBuiltInSkills(): void {
    skillRegistry.register(selfReflectSkill);
    skillRegistry.register(selfEvolveSkill);
    skillRegistry.register(memorySearchSkill);
    logger.info(`Built-in skills registered: ${skillRegistry.listNames().join(", ")}`);
  }

  get(name: string): AgentDefinition | undefined {
    return this.agents.get(name);
  }

  getAll(): AgentDefinition[] {
    return Array.from(this.agents.values());
  }

  list(): string[] {
    return Array.from(this.agents.keys());
  }

  has(name: string): boolean {
    return this.agents.has(name);
  }

  async create(request: AgentCreateRequest): Promise<AgentDefinition> {
    if (this.agents.has(request.name)) {
      throw new Error(`Agent already exists: ${request.name}`);
    }

    const config = getConfig();
    const baseDir = resolve(config.agents.baseDir);
    const templateDir = join(baseDir, "_template");
    const newDir = join(baseDir, request.name);

    if (!existsSync(templateDir)) {
      throw new Error("Agent template directory not found");
    }

    await cp(templateDir, newDir, { recursive: true });

    // Override .md files if provided
    if (request.identity) {
      await writeFile(join(newDir, "IDENTITY.md"), request.identity, "utf-8");
    }
    if (request.soul) {
      await writeFile(join(newDir, "SOUL.md"), request.soul, "utf-8");
    }
    if (request.mission) {
      await writeFile(join(newDir, "MISSION.md"), request.mission, "utf-8");
    }

    // Override config if provided
    if (request.config) {
      const { parse: parseYaml, stringify: stringifyYaml } = await import("yaml");
      const existingConfig = existsSync(join(newDir, "agent.config.yaml"))
        ? parseYaml(await (await import("node:fs/promises")).readFile(join(newDir, "agent.config.yaml"), "utf-8"))
        : {};
      const merged = { ...existingConfig, ...request.config };
      await writeFile(join(newDir, "agent.config.yaml"), stringifyYaml(merged), "utf-8");
    }

    const agentDef = await loadAgent(newDir);
    this.agents.set(agentDef.name, agentDef);
    logger.info(`Agent created: ${request.name}`);

    return agentDef;
  }

  remove(name: string): boolean {
    const removed = this.agents.delete(name);
    if (removed) logger.info(`Agent removed from registry: ${name}`);
    return removed;
  }

  async reload(name: string): Promise<AgentDefinition | null> {
    const existing = this.agents.get(name);
    if (!existing) return null;

    const reloaded = await loadAgent(existing.folderPath);
    const localSkills = await loadSkillsFromDir(join(existing.folderPath, "skills"));
    reloaded.skills = [...reloaded.skills, ...localSkills];

    this.agents.set(name, reloaded);
    logger.info(`Agent reloaded: ${name}`);
    return reloaded;
  }
}

export const agentRegistry = new AgentRegistry();
