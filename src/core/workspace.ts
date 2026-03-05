import { mkdir, readFile, writeFile, readdir, rm, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { logger } from "../utils/logger.js";

export interface ArtifactMeta {
  name: string;
  size: number;
  createdAt: string;
  modifiedAt: string;
}

const DEFAULT_DATA_DIR = resolve(process.cwd(), "data");

export class WorkspaceManager {
  private baseDir: string;

  constructor(baseDir?: string) {
    this.baseDir = baseDir ?? DEFAULT_DATA_DIR;
  }

  async create(tenantId: string, userId: string, sessionId?: string): Promise<string> {
    const sid = sessionId ?? randomUUID();
    const dir = this.getPath(tenantId, userId, sid);
    if (!existsSync(dir)) {
      await mkdir(dir, { recursive: true });
      logger.info(`Workspace created: tenant=${tenantId} user=${userId} session=${sid}`);
    }
    return sid;
  }

  getPath(tenantId: string, userId: string, sessionId: string): string {
    return join(this.baseDir, "tenants", tenantId, "users", userId, "workspaces", sessionId);
  }

  private artifactPath(tenantId: string, userId: string, sessionId: string, name: string): string {
    return join(this.getPath(tenantId, userId, sessionId), name);
  }

  async ensureExists(tenantId: string, userId: string, sessionId: string): Promise<void> {
    const dir = this.getPath(tenantId, userId, sessionId);
    if (!existsSync(dir)) {
      await mkdir(dir, { recursive: true });
    }
  }

  async writeArtifact(tenantId: string, userId: string, sessionId: string, name: string, content: string | Buffer): Promise<string> {
    await this.ensureExists(tenantId, userId, sessionId);
    const filePath = this.artifactPath(tenantId, userId, sessionId, name);

    const dir = join(filePath, "..");
    if (!existsSync(dir)) await mkdir(dir, { recursive: true });

    await writeFile(filePath, content, typeof content === "string" ? "utf-8" : undefined);
    logger.info(`Artifact written: tenant=${tenantId} session=${sessionId} file=${name}`);
    return filePath;
  }

  async readArtifact(tenantId: string, userId: string, sessionId: string, name: string): Promise<string | null> {
    const filePath = this.artifactPath(tenantId, userId, sessionId, name);
    if (!existsSync(filePath)) return null;
    return readFile(filePath, "utf-8");
  }

  async listArtifacts(tenantId: string, userId: string, sessionId: string): Promise<ArtifactMeta[]> {
    const dir = this.getPath(tenantId, userId, sessionId);
    if (!existsSync(dir)) return [];

    const entries = await readdir(dir, { withFileTypes: true });
    const artifacts: ArtifactMeta[] = [];

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const filePath = join(dir, entry.name);
      const info = await stat(filePath);
      artifacts.push({
        name: entry.name,
        size: info.size,
        createdAt: info.birthtime.toISOString(),
        modifiedAt: info.mtime.toISOString(),
      });
    }

    return artifacts;
  }

  async cleanup(tenantId: string, userId: string, sessionId: string): Promise<void> {
    const dir = this.getPath(tenantId, userId, sessionId);
    if (existsSync(dir)) {
      await rm(dir, { recursive: true });
      logger.info(`Workspace cleaned up: tenant=${tenantId} session=${sessionId}`);
    }
  }
}

export const workspaceManager = new WorkspaceManager();
