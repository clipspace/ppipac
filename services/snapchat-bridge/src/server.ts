import Fastify, {
  LogController,
  type FastifyInstance,
} from "fastify";

import { SnapchatSessionManager } from "./accounts/manager.js";
import { headerValue } from "./auth.js";
import type { SnapchatBridgeConfig } from "./config.js";
import {
  BadRequestError,
  BridgeError,
  UnsupportedError,
} from "./errors.js";
import type { LoggerLike } from "./events.js";
import {
  SERVICE_NAME,
  SERVICE_VERSION,
} from "./types.js";
import {
  parseDirectChatRequest,
  parseDirectorySearchQuery,
  parseLoginBody,
  parseReadRequest,
  parseSendRequest,
  parseStartRequest,
  parseTypingRequest,
  requireUuid,
} from "./validation.js";

export { SERVICE_NAME, SERVICE_VERSION };

interface AccountParams {
  accountId: string;
}

export interface BuildServerOptions {
  manager?: SnapchatSessionManager;
}

const UNSUPPORTED_ROUTES: ReadonlyArray<{ path: string; label: string }> = [
  { path: "edit", label: "editing messages" },
  { path: "delete", label: "deleting messages" },
  { path: "leave", label: "leaving chats" },
  { path: "react", label: "reactions" },
  { path: "vote", label: "poll votes" },
  { path: "poll/close", label: "closing polls" },
  { path: "chats/mute", label: "chat mute" },
];

export function buildServer(
  config: SnapchatBridgeConfig,
  options: BuildServerOptions = {},
): FastifyInstance {
  const app = Fastify({
    logger: { level: config.logLevel },
    bodyLimit: config.bodyLimitBytes,
    logController: new LogController({ disableRequestLogging: true }),
  });

  const manager =
    options.manager ??
    new SnapchatSessionManager({
      config,
      logger: app.log as unknown as LoggerLike,
    });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof BridgeError) {
      reply.code(error.statusCode).send({
        error: { code: error.code, message: error.message },
      });
      return;
    }

    const maybeStatus = (error as { statusCode?: unknown }).statusCode;
    const statusCode = typeof maybeStatus === "number" ? maybeStatus : 500;
    if (statusCode === 413) {
      reply.code(413).send({
        error: { code: "bad_request", message: "request body is too large" },
      });
      return;
    }
    if (statusCode === 415) {
      reply.code(415).send({
        error: { code: "bad_request", message: "unsupported content type" },
      });
      return;
    }
    if (statusCode >= 400 && statusCode < 500) {
      reply.code(statusCode).send({
        error: { code: "bad_request", message: "invalid request" },
      });
      return;
    }

    request.log.error(
      { errorType: error instanceof Error ? error.name : "unknown" },
      "unhandled snapchat-bridge error",
    );
    reply.code(500).send({
      error: { code: "internal_error", message: "internal bridge error" },
    });
  });

  app.setNotFoundHandler((_request, reply) => {
    reply.code(404).send({
      error: { code: "not_found", message: "route not found" },
    });
  });

  app.get("/health", async () => ({
    status: "ok",
    service: SERVICE_NAME,
    version: SERVICE_VERSION,
  }));

  app.get("/", async () => ({
    service: SERVICE_NAME,
    version: SERVICE_VERSION,
    protocol: "internal; see docs/BETA-CONTRACT.md",
  }));

  // Fail closed before body parsing: an unauthenticated caller cannot make the
  // bridge allocate or parse a request body, and an empty token rejects all.
  app.addHook("onRequest", async (request, reply) => {
    if (!request.url.startsWith("/accounts/")) return;
    const token = headerValue(request.headers["x-bridge-token"]);
    const match = /^\/accounts\/([^/?]+)/.exec(request.url);
    const accountId = match?.[1];
    if (!manager.authorize(accountId, token)) {
      await reply.code(401).send({
        error: {
          code: "unauthorized",
          message: "invalid or missing bridge token",
        },
      });
    }
  });

  app.addHook("onClose", async () => {
    await manager.shutdown();
  });

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/start",
    async (request) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const authToken = headerValue(request.headers["x-bridge-token"]);
      return manager.start(
        accountId,
        parseStartRequest(request.body, config),
        authToken,
      );
    },
  );

  app.post<{ Params: AccountParams }>("/accounts/:accountId/stop", async (request) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    return manager.stop(accountId);
  });

  app.get<{ Params: AccountParams }>("/accounts/:accountId/status", async (request) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    return manager.status(accountId);
  });

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/login/start",
    async (request) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parseLoginBody(request.body);
      return manager.loginStart(accountId, body.credentials);
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/login/verify",
    async (request) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parseLoginBody(request.body);
      return manager.loginVerify(accountId, body.credentials);
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/send",
    async (request) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      return manager.send(accountId, parseSendRequest(request.body));
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/read",
    async (request, reply) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      await manager.read(accountId, parseReadRequest(request.body));
      await reply.send({ status: "ok" });
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/typing",
    async (request, reply) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      await manager.typing(accountId, parseTypingRequest(request.body));
      await reply.send({ status: "ok" });
    },
  );

  app.get<{
    Params: AccountParams;
    Querystring: Record<string, string | string[] | undefined>;
  }>("/accounts/:accountId/directory/search", async (request) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    const query = parseDirectorySearchQuery(request.query);
    return manager.directorySearch(accountId, query);
  });

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/chats/direct",
    async (request) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parseDirectChatRequest(request.body);
      return manager.directChat(accountId, body);
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/logout",
    async (request, reply) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const status = await manager.logout(accountId);
      await reply.send({ status: "ok", account: status });
    },
  );

  for (const route of UNSUPPORTED_ROUTES) {
    app.post<{ Params: AccountParams }>(
      `/accounts/:accountId/${route.path}`,
      async (request) => {
        requireUuid(request.params.accountId, "accountId");
        throw new UnsupportedError(`Snapchat Web does not support ${route.label}`);
      },
    );
  }

  return app;
}

export { BadRequestError };
