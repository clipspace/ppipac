import Fastify, {
  LogController,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from "fastify";

import { headerValue, verifyBridgeToken } from "./auth.js";
import type { BridgeConfig } from "./config.js";
import { BadRequestError, BridgeError } from "./errors.js";
import type { LoggerLike } from "./events.js";
import type { ServerClient } from "./server-client.js";
import { SessionManager } from "./sessions/manager.js";
import {
  SERVICE_NAME,
  SERVICE_VERSION,
  type DeleteRequest,
  type EditRequest,
  type MediaKind,
  type ReadRequest,
  type SendMediaInput,
  type SendRequest,
  type StartSessionRequest,
  type TypingRequest,
} from "./types.js";
import {
  optionalBoolean,
  optionalString,
  parseHttpUrl,
  requireBoolean,
  requireRecord,
  requireString,
  requireUuid,
} from "./validation.js";
import type { WhatsAppAdapter } from "./whatsapp/adapter.js";

export { SERVICE_NAME, SERVICE_VERSION };

interface SessionParams {
  userId: string;
}

const MEDIA_KINDS: readonly MediaKind[] = [
  "image",
  "video",
  "audio",
  "document",
  "sticker",
];

/** Optional dependency overrides; production uses the defaults. */
export interface BuildServerOptions {
  server?: ServerClient;
  adapter?: WhatsAppAdapter;
}

export function buildServer(
  config: BridgeConfig,
  options: BuildServerOptions = {},
): FastifyInstance {
  const app = Fastify({
    logger: { level: config.logLevel },
    bodyLimit: config.bodyLimitBytes,
    logController: new LogController({ disableRequestLogging: true }),
  });

  const manager = new SessionManager({
    config,
    logger: app.log as unknown as LoggerLike,
    ...(options.server !== undefined ? { server: options.server } : {}),
    ...(options.adapter !== undefined ? { adapter: options.adapter } : {}),
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof BridgeError) {
      reply.code(error.statusCode).send({
        error: { code: error.code, message: error.message },
      });
      return;
    }

    const maybeStatus = (error as { statusCode?: unknown }).statusCode;
    const statusCode =
      typeof maybeStatus === "number" ? maybeStatus : 500;
    if (statusCode === 413) {
      reply.code(413).send({
        error: { code: "bad_request", message: "request body is too large" },
      });
      return;
    }
    if (statusCode >= 400 && statusCode < 500) {
      reply.code(statusCode).send({
        error: { code: "bad_request", message: "invalid request" },
      });
      return;
    }

    request.log.error({ err: error }, "unhandled whatsapp-bridge error");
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
    protocol: "internal; see docs/API.md",
  }));

  // Runs before content-type parsing, so an unauthenticated caller cannot make
  // the bridge allocate or parse a request body. Fail closed when the expected
  // token is empty.
  app.addHook("onRequest", async (request, reply) => {
    if (!request.url.startsWith("/sessions/")) return;
    const token = headerValue(request.headers["x-bridge-token"]);
    if (!verifyBridgeToken(token, config.bridgeToken)) {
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

  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/start",
    async (request, reply) => {
      const userId = requireUuid(request.params.userId, "userId");
      const body = parseStartRequest(request.body);
      const status = await manager.start(userId, body);
      request.log.info({ userId, adapter: manager.adapterName }, "session start");
      await reply.send(status);
    },
  );

  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/stop",
    async (request, reply) => {
      const userId = requireUuid(request.params.userId, "userId");
      const status = await manager.stop(userId);
      request.log.info({ userId }, "session stop");
      await reply.send(status);
    },
  );

  app.get<{ Params: SessionParams }>(
    "/sessions/:userId/status",
    async (request) => {
      const userId = requireUuid(request.params.userId, "userId");
      return manager.status(userId);
    },
  );

  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/send",
    async (request) => {
      const userId = requireUuid(request.params.userId, "userId");
      const body = parseSendRequest(request.body);
      return manager.send(userId, body);
    },
  );

  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/messages/edit",
    async (request, reply) => {
      const userId = requireUuid(request.params.userId, "userId");
      const body = parseEditRequest(request.body);
      await manager.edit(userId, body);
      await reply.send({ status: "ok" });
    },
  );

  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/messages/delete",
    async (request, reply) => {
      const userId = requireUuid(request.params.userId, "userId");
      const body = parseDeleteRequest(request.body);
      await manager.delete(userId, body);
      await reply.send({ status: "ok" });
    },
  );

  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/messages/read",
    async (request, reply) => {
      const userId = requireUuid(request.params.userId, "userId");
      const body = parseReadRequest(request.body);
      await manager.read(userId, body);
      await reply.send({ status: "ok" });
    },
  );

  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/typing",
    async (request, reply) => {
      const userId = requireUuid(request.params.userId, "userId");
      const body = parseTypingRequest(request.body);
      await manager.typing(userId, body);
      await reply.send({ status: "ok" });
    },
  );

  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/logout",
    async (request, reply) => {
      const userId = requireUuid(request.params.userId, "userId");
      await manager.logout(userId);
      request.log.info({ userId }, "session logout");
      await reply.send({ status: "ok" });
    },
  );

  return app;
}

/* ------------------------------------------------------------------------- */
/* Request parsing                                                           */
/* ------------------------------------------------------------------------- */

function parseStartRequest(body: unknown): StartSessionRequest {
  const record = requireRecord(body);
  return {
    event_url: parseHttpUrl(record["event_url"], "event_url"),
    internal_base_url: parseHttpUrl(
      record["internal_base_url"],
      "internal_base_url",
    ),
  };
}

function parseSendRequest(body: unknown): SendRequest {
  const record = requireRecord(body);
  const media = parseSendMedia(record["media"]);
  const text = optionalString(record, "text", 65_536);
  if (text === null && media === null) {
    throw new BadRequestError("text or media is required");
  }
  return {
    remote_id: requireString(record, "remote_id", 256),
    text,
    reply_to_remote_id: optionalString(record, "reply_to_remote_id", 256),
    view_once: optionalBoolean(record, "view_once", false),
    media,
  };
}

function parseSendMedia(value: unknown): SendMediaInput | null {
  if (value === undefined || value === null) return null;
  const record = requireRecord(value);
  const rawKind = requireString(record, "kind", 32);
  if (!MEDIA_KINDS.includes(rawKind as MediaKind)) {
    throw new BadRequestError(
      `kind must be one of: ${MEDIA_KINDS.join(", ")}`,
    );
  }
  return {
    id: requireString(record, "id", 256),
    kind: rawKind as MediaKind,
    mime_type: requireString(record, "mime_type", 256),
    file_name: optionalString(record, "file_name", 1_024),
    view_once: optionalBoolean(record, "view_once", false),
  };
}

function parseEditRequest(body: unknown): EditRequest {
  const record = requireRecord(body);
  return {
    remote_id: requireString(record, "remote_id", 256),
    message_remote_id: requireString(record, "message_remote_id", 256),
    text: requireString(record, "text", 65_536),
  };
}

function parseDeleteRequest(body: unknown): DeleteRequest {
  const record = requireRecord(body);
  return {
    remote_id: requireString(record, "remote_id", 256),
    message_remote_id: requireString(record, "message_remote_id", 256),
    for_everyone: requireBoolean(record, "for_everyone"),
  };
}

function parseReadRequest(body: unknown): ReadRequest {
  const record = requireRecord(body);
  const rawIds = record["message_remote_ids"];
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    throw new BadRequestError(
      "message_remote_ids must be a non-empty array of strings",
    );
  }
  if (rawIds.length > 1_000) {
    throw new BadRequestError("message_remote_ids is too large");
  }
  const messageIds = rawIds.map((value) => {
    if (typeof value !== "string" || value.length === 0 || value.length > 256) {
      throw new BadRequestError(
        "message_remote_ids must contain non-empty strings",
      );
    }
    return value;
  });
  return {
    remote_id: requireString(record, "remote_id", 256),
    message_remote_ids: messageIds,
  };
}

function parseTypingRequest(body: unknown): TypingRequest {
  const record = requireRecord(body);
  return {
    remote_id: requireString(record, "remote_id", 256),
    is_typing: requireBoolean(record, "is_typing"),
  };
}

/* ------------------------------------------------------------------------- */
/* Unused route helper types kept for Fastify generic readability             */
/* ------------------------------------------------------------------------- */

export type BridgeRequest = FastifyRequest<{ Params: SessionParams }>;
export type BridgeReply = FastifyReply;
