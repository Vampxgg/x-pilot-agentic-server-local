import { readdir } from "node:fs/promises";
import { readFileSync, existsSync } from "node:fs";
import { join, basename } from "node:path";
import { parse as parseYaml } from "yaml";
import { readMarkdownContent } from "../utils/md-parser.js";
import { getConfig } from "../utils/config.js";
import { logger } from "../utils/logger.js";
import type { AgentDefinition, AgentConfig, AgentPromptFiles, SkillDefinition } from "./types.js";

const PROMPT_FILE_MAP: Record<string, keyof AgentPromptFiles> = {
  "IDENTITY.md": "identity",
  "SOUL.md": "soul",
  "MISSION.md": "mission",
  "TOOLS.md": "tools",
  "BOOTSTRAP.md": "bootstrap",
  "HEARTBEAT.md": "heartbeat",
};

function loadAgentConfig(folderPath: string): AgentConfig {
  const configPath = join(folderPath, "agent.config.yaml");
  const defaults = getConfig().agents.defaults;

  const base: AgentConfig = {
    model: defaults.model,
    workerModel: defaults.workerModel,
    fallbackModels: defaults.fallbackModels,
    maxConcurrency: defaults.maxConcurrency,
    allowedTools: defaults.allowedTools ?? ["*"],
    heartbeat: { ...defaults.heartbeat },
    evolution: { ...defaults.evolution },
    timeout: defaults.timeout,
  };

  if (!existsSync(configPath)) return base;

  try {
    const raw = readFileSync(configPath, "utf-8");
    const parsed = parseYaml(raw) as Partial<AgentConfig>;
    return {
      ...base,
      ...parsed,
      heartbeat: { ...base.heartbeat, ...parsed.heartbeat },
      evolution: { ...base.evolution, ...parsed.evolution },
      fallbackModels: parsed.fallbackModels ?? base.fallbackModels,
      outputFormat: parsed.outputFormat ?? base.outputFormat,
      retry: parsed.retry ?? base.retry,
      pipeline: parsed.pipeline ?? base.pipeline,
    };
  } catch (err) {
    logger.warn(`Failed to parse agent config at ${configPath}: ${err}`);
    return base;
  }
}

async function loadPromptFiles(folderPath: string): Promise<AgentPromptFiles> {
  const prompts: AgentPromptFiles = {};
  const entries = await readdir(folderPath);

  for (const entry of entries) {
    const key = PROMPT_FILE_MAP[entry];
    if (key) {
      const content = await readMarkdownContent(join(folderPath, entry));
      if (content) prompts[key] = content;
    }
  }

  // Also load any extra .md files not in the standard set
  for (const entry of entries) {
    if (entry.endsWith(".md") && !PROMPT_FILE_MAP[entry] && entry !== "README.md") {
      const key = entry.replace(".md", "").toLowerCase();
      const content = await readMarkdownContent(join(folderPath, entry));
      if (content) prompts[key] = content;
    }
  }

  return prompts;
}

async function loadSkills(folderPath: string): Promise<SkillDefinition[]> {
  const skillsDir = join(folderPath, "skills");
  if (!existsSync(skillsDir)) return [];

  const entries = await readdir(skillsDir);
  const skills: SkillDefinition[] = [];

  for (const entry of entries) {
    if (!entry.endsWith(".md")) continue;
    const filePath = join(skillsDir, entry);
    const content = await readMarkdownContent(filePath);
    if (!content) continue;

    skills.push({
      name: entry.replace(".md", ""),
      description: content.split("\n")[0] ?? entry,
      content,
      filePath,
    });
  }

  return skills;
}

export async function loadAgent(folderPath: string): Promise<AgentDefinition> {
  const name = basename(folderPath);
  logger.info(`Loading agent: ${name} from ${folderPath}`);

  const [prompts, config, skills] = await Promise.all([
    loadPromptFiles(folderPath),
    Promise.resolve(loadAgentConfig(folderPath)),
    loadSkills(folderPath),
  ]);

  return {
    name,
    folderPath,
    prompts,
    config,
    skills,
    memoryPath: join(folderPath, "memory"),
  };
}

export async function discoverAgents(baseDir: string): Promise<string[]> {
  if (!existsSync(baseDir)) return [];

  const entries = await readdir(baseDir, { withFileTypes: true });
  return entries
    .filter((e) => e.isDirectory() && !e.name.startsWith("_"))
    .map((e) => join(baseDir, e.name));
}
