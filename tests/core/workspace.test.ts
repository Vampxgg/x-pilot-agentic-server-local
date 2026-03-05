import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { resolve } from "node:path";
import { existsSync, rmSync } from "node:fs";
import { WorkspaceManager } from "../../src/core/workspace.js";

const TEST_DIR = resolve(process.cwd(), ".test-data");
const TENANT = "test-tenant";

describe("WorkspaceManager", () => {
  let ws: WorkspaceManager;

  beforeEach(() => {
    if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true });
    ws = new WorkspaceManager(TEST_DIR);
  });

  afterEach(() => {
    if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true });
  });

  it("should create a workspace and return sessionId", async () => {
    const sid = await ws.create(TENANT, "test-session");
    expect(sid).toBe("test-session");
    expect(existsSync(ws.getPath(TENANT, "test-session"))).toBe(true);
  });

  it("should auto-generate sessionId if not provided", async () => {
    const sid = await ws.create(TENANT);
    expect(sid).toBeTruthy();
    expect(sid.length).toBeGreaterThan(10);
  });

  it("should write and read artifacts", async () => {
    const sid = await ws.create(TENANT, "ws-1");
    await ws.writeArtifact(TENANT, sid, "research.md", "# Research\nThis is research content.");
    const content = await ws.readArtifact(TENANT, sid, "research.md");
    expect(content).toContain("Research");
    expect(content).toContain("research content");
  });

  it("should return null for non-existent artifact", async () => {
    const sid = await ws.create(TENANT, "ws-2");
    const content = await ws.readArtifact(TENANT, sid, "missing.txt");
    expect(content).toBeNull();
  });

  it("should list artifacts", async () => {
    const sid = await ws.create(TENANT, "ws-3");
    await ws.writeArtifact(TENANT, sid, "file-a.md", "a");
    await ws.writeArtifact(TENANT, sid, "file-b.tsx", "b");

    const artifacts = await ws.listArtifacts(TENANT, sid);
    expect(artifacts.length).toBe(2);
    expect(artifacts.map((a) => a.name).sort()).toEqual(["file-a.md", "file-b.tsx"]);
  });

  it("should cleanup workspace", async () => {
    const sid = await ws.create(TENANT, "ws-cleanup");
    await ws.writeArtifact(TENANT, sid, "temp.txt", "temp");
    expect(existsSync(ws.getPath(TENANT, sid))).toBe(true);

    await ws.cleanup(TENANT, sid);
    expect(existsSync(ws.getPath(TENANT, sid))).toBe(false);
  });

  it("should support nested artifact paths", async () => {
    const sid = await ws.create(TENANT, "ws-nested");
    await ws.writeArtifact(TENANT, sid, "scenes/scene-1.tsx", "export default () => <div>Scene 1</div>");
    const content = await ws.readArtifact(TENANT, sid, "scenes/scene-1.tsx");
    expect(content).toContain("Scene 1");
  });

  it("should isolate different tenants", async () => {
    const sid = "shared-session";
    await ws.create("tenant-a", sid);
    await ws.create("tenant-b", sid);

    await ws.writeArtifact("tenant-a", sid, "secret.md", "Tenant A secret");
    await ws.writeArtifact("tenant-b", sid, "secret.md", "Tenant B secret");

    const contentA = await ws.readArtifact("tenant-a", sid, "secret.md");
    const contentB = await ws.readArtifact("tenant-b", sid, "secret.md");

    expect(contentA).toBe("Tenant A secret");
    expect(contentB).toBe("Tenant B secret");
    expect(contentA).not.toBe(contentB);
  });
});
