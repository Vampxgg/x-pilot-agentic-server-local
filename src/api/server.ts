import Fastify from "fastify";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import multipart from "@fastify/multipart";
import { getConfig } from "../utils/config.js";
import { logger } from "../utils/logger.js";
import { authMiddleware } from "./middleware/auth.js";
import { registerAgentRoutes } from "./routes/agent.routes.js";
import { registerTaskRoutes } from "./routes/task.routes.js";
import { registerHealthRoutes } from "./routes/health.routes.js";
import { registerBusinessRoutes } from "./routes/business.routes.js";

export async function createServer() {
  const app = Fastify({ logger: false });

  await app.register(cors, { origin: true });
  await app.register(websocket);
  await app.register(multipart, { limits: { fileSize: 50 * 1024 * 1024 } });

  app.addHook("preHandler", authMiddleware);

  registerHealthRoutes(app);
  registerAgentRoutes(app);
  registerTaskRoutes(app);
  registerBusinessRoutes(app);

  return app;
}

export async function startServer() {
  const config = getConfig();
  const app = await createServer();

  try {
    await app.listen({ port: config.server.port, host: config.server.host });
    logger.info(`X-Pilot Agentic Server running at http://${config.server.host}:${config.server.port}`);
  } catch (err) {
    logger.error(`Server failed to start: ${err}`);
    process.exit(1);
  }

  return app;
}
