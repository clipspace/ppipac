import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";

import { headerValue, verifyBridgeToken } from "./auth.js";
import type { BridgeConfig } from "./config.js";

export const SERVICE_NAME = "whatsapp-bridge";
export const SERVICE_VERSION = "0.1.0";

interface SessionParams {
  userId: string;
}

function notImplemented(action: string) {
  return async (
    request: FastifyRequest<{ Params: SessionParams }>,
    reply: FastifyReply,
  ): Promise<void> => {
    request.log.info(
      { action, userId: request.params.userId },
      "placeholder bridge route called",
    );
    await reply.code(501).send({
      error: {
        code: "not_implemented",
        message: `${action} is not implemented in the phase 0 scaffold`,
      },
    });
  };
}

export function buildServer(config: BridgeConfig): FastifyInstance {
  const app = Fastify({
    logger: { level: config.logLevel },
    disableRequestLogging: false,
  });

  app.get("/health", async () => ({
    status: "ok",
    service: SERVICE_NAME,
    version: SERVICE_VERSION,
  }));

  app.get("/", async () => ({
    service: SERVICE_NAME,
    version: SERVICE_VERSION,
    protocol: "internal; see docs/API.md",
  }));

  // Only /sessions/* is internal-authenticated. /health stays open so the
  // server (and container healthchecks) can probe the sidecar.
  app.addHook("preHandler", async (request, reply) => {
    if (!request.url.startsWith("/sessions/")) return;
    const token = headerValue(request.headers["x-bridge-token"]);
    if (!verifyBridgeToken(token, config.bridgeToken)) {
      await reply.code(401).send({
        error: { code: "unauthorized", message: "invalid or missing bridge token" },
      });
    }
  });

  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/start",
    notImplemented("session start"),
  );
  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/stop",
    notImplemented("session stop"),
  );
  app.get<{ Params: SessionParams }>(
    "/sessions/:userId/status",
    notImplemented("session status"),
  );
  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/send",
    notImplemented("session send"),
  );
  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/logout",
    notImplemented("session logout"),
  );

  return app;
}
