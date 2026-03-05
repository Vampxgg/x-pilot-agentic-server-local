import { tool } from "@langchain/core/tools";
import { z } from "zod";
import type { StructuredToolInterface } from "@langchain/core/tools";
import { workspaceManager } from "../../core/workspace.js";
import { eventBus } from "../../core/event-bus.js";

export function createWorkspaceWriteTool(tenantId: string, userId: string, sessionId: string, agentName: string): StructuredToolInterface {
  return tool(
    async ({ name, content }) => {
      try {
        await workspaceManager.writeArtifact(tenantId, userId, sessionId, name, content);
        eventBus.emitArtifactCreated(agentName, sessionId, name);
        return JSON.stringify({ success: true, path: name, sessionId });
      } catch (err) {
        return JSON.stringify({ success: false, error: err instanceof Error ? err.message : String(err) });
      }
    },
    {
      name: "workspace_write",
      description:
        "Write a file/artifact to the shared workspace. All agents in the same session can read it. " +
        "Use for sharing research docs, scripts, code, images, and any intermediate outputs between agents.",
      schema: z.object({
        name: z.string().describe("File name/path within workspace (e.g., 'research.md', 'scenes/scene-1.tsx')"),
        content: z.string().describe("File content to write"),
      }),
    },
  );
}

export function createWorkspaceReadTool(tenantId: string, userId: string, sessionId: string): StructuredToolInterface {
  return tool(
    async ({ name }) => {
      try {
        const content = await workspaceManager.readArtifact(tenantId, userId, sessionId, name);
        if (content === null) {
          return JSON.stringify({ success: false, error: `Artifact not found: ${name}` });
        }
        return JSON.stringify({ success: true, name, content: content.slice(0, 50_000) });
      } catch (err) {
        return JSON.stringify({ success: false, error: err instanceof Error ? err.message : String(err) });
      }
    },
    {
      name: "workspace_read",
      description: "Read a file/artifact from the shared workspace written by you or another agent in the same session.",
      schema: z.object({
        name: z.string().describe("File name/path to read from workspace"),
      }),
    },
  );
}

export function createWorkspaceListTool(tenantId: string, userId: string, sessionId: string): StructuredToolInterface {
  return tool(
    async () => {
      try {
        const artifacts = await workspaceManager.listArtifacts(tenantId, userId, sessionId);
        return JSON.stringify({ success: true, sessionId, artifacts });
      } catch (err) {
        return JSON.stringify({ success: false, error: err instanceof Error ? err.message : String(err) });
      }
    },
    {
      name: "workspace_list",
      description: "List all files/artifacts in the shared workspace for this session.",
      schema: z.object({}),
    },
  );
}
