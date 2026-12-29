import { Readable } from "node:stream";

import Fastify, {
  LogController,
  type FastifyInstance,
  type FastifyRequest,
} from "fastify";

import { headerValue, verifyBridgeToken } from "./auth.js";
import type { MetaConfig } from "./config.js";
import {
  BadRequestError,
  BridgeError,
  GraphApiError,
  NotFoundError,
  UnauthorizedError,
} from "./errors.js";
import type { LoggerLike } from "./events.js";
import type { ServerClient } from "./server-client.js";
import { MetaSessionManager } from "./sessions/manager.js";
import {
  SERVICE_NAME,
  SERVICE_VERSION,
  type MetaSource,
} from "./types.js";
import type { MetaAdapter } from "./meta/session.js";
import {
  FACEBOOK_CAPABILITIES,
  INSTAGRAM_CAPABILITIES,
} from "./meta/capabilities.js";
import {
  parseDeleteRequest,
  parseDirectChatRequest,
  parseDirectorySearchQuery,
  parseEditRequest,
  parseInstagramCommentRepliesQuery,
  parseInstagramCommentRequest,
  parseInstagramCommentsQuery,
  parseInstagramMediaLikeRequest,
  parseInstagramMediaSaveRequest,
  parseInstagramMediaSeenRequest,
  parseLoginBody,
  parseLeaveRequest,
  parseMuteRequest,
  parsePollCloseRequest,
  parseReactRequest,
  parseReadRequest,
  parseSendRequest,
  parseStartRequest,
  parseTypingRequest,
  parseVoteRequest,
} from "./requests.js";
import {
  normalizeInstagramUserPk,
  shortcodeToMediaPk,
} from "./instagram-user/browse.js";
import { firstString, requireUuid } from "./validation.js";

export { SERVICE_NAME, SERVICE_VERSION };

interface AccountParams {
  accountId: string;
}

export interface BuildServerOptions {
  manager?: MetaSessionManager;
  serverClient?: ServerClient;
  adapters?: Partial<Record<MetaSource, MetaAdapter>>;
}

const SOURCE_METADATA = [
  {
    id: "facebook",
    label: "Facebook Messenger",
    capabilities: FACEBOOK_CAPABILITIES,
    docs_url: "https://developers.facebook.com/docs/messenger-platform",
    credentials: [
      { name: "app_id", type: "string", required: false },
      { name: "app_secret", type: "string", required: true, secret: true },
      { name: "verify_token", type: "string", required: true, secret: true },
      { name: "page_id", type: "string", required: true },
      { name: "page_access_token", type: "string", required: true, secret: true },
      { name: "graph_api_version", type: "string", required: false },
      { name: "graph_base_url", type: "string", required: false },
      { name: "display_name", type: "string", required: false },
      { name: "resolve_profiles", type: "boolean", required: false },
    ],
  },
  {
    id: "instagram",
    label: "Instagram",
    capabilities: INSTAGRAM_CAPABILITIES,
    docs_url: "https://developers.facebook.com/docs/instagram-platform",
    credentials: [
      { name: "app_id", type: "string", required: false },
      { name: "app_secret", type: "string", required: true, secret: true },
      { name: "verify_token", type: "string", required: true, secret: true },
      { name: "page_id", type: "string", required: false },
      { name: "page_access_token", type: "string", required: false, secret: true },
      { name: "ig_user_id", type: "string", required: true },
      { name: "access_token", type: "string", required: true, secret: true },
      { name: "graph_api_version", type: "string", required: false },
      { name: "graph_base_url", type: "string", required: false },
      { name: "display_name", type: "string", required: false },
      { name: "resolve_profiles", type: "boolean", required: false },
    ],
  },
];

export function buildServer(
  config: MetaConfig,
  options: BuildServerOptions = {},
): FastifyInstance {
  const app = Fastify({
    logger: { level: config.logLevel },
    bodyLimit: config.bodyLimitBytes,
    logController: new LogController({ disableRequestLogging: true }),
  });

  const manager =
    options.manager ??
    new MetaSessionManager({
      config,
      logger: app.log as unknown as LoggerLike,
      ...(options.serverClient === undefined
        ? {}
        : { server: options.serverClient }),
      ...(options.adapters === undefined
        ? {}
        : { adapters: options.adapters }),
    });

  // Meta signs the exact bytes it sends. Replace the default JSON parser so
  // the raw body survives alongside the parsed object.
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser(
    "application/json",
    { parseAs: "buffer" },
    (request, body, done) => {
      const buffer = Buffer.isBuffer(body)
        ? body
        : Buffer.from(body as unknown as string);
      request.rawBody = buffer;
      if (buffer.length === 0) {
        done(null, {});
        return;
      }
      try {
        done(null, JSON.parse(buffer.toString("utf8")) as unknown);
      } catch {
        done(new Error("invalid JSON"), undefined);
      }
    },
  );

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof BridgeError) {
      reply.code(error.statusCode).send({
        error: { code: error.code, message: error.message },
      });
      return;
    }
    if (error instanceof GraphApiError) {
      reply.code(502).send({
        error: { code: "bridge_unavailable", message: error.message },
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
    if (statusCode >= 400 && statusCode < 500) {
      reply.code(statusCode).send({
        error: { code: "bad_request", message: "invalid request" },
      });
      return;
    }

    request.log.error(
      { errorType: error instanceof Error ? error.name : "unknown" },
      "unhandled bridge-meta error",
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

  /**
   * Verify Meta's HMAC over the exact bytes before Fastify parses JSON. An
   * invalid/missing signature is rejected without interpreting the payload.
   */
  app.addHook("preParsing", async (request, _reply, payload) => {
    const path = request.url.split("?")[0];
    if (request.method !== "POST" || path !== "/webhook") return payload;

    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of payload) {
      const buffer = Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(String(chunk), "utf8");
      total += buffer.length;
      if (total > config.bodyLimitBytes) {
        throw new BridgeError(
          "bad_request",
          "request body is too large",
          413,
        );
      }
      chunks.push(buffer);
    }

    const rawBody = Buffer.concat(chunks);
    request.rawBody = rawBody;
    const signed = manager.verifySignature(
      rawBody,
      headerValue(request.headers["x-hub-signature-256"]),
    );
    if (signed.size === 0) {
      throw new UnauthorizedError("invalid or missing webhook signature");
    }
    request.signedAccountIds = signed;
    return Readable.from(rawBody);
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

  app.get("/sources", async () => ({
    sources: SOURCE_METADATA,
  }));

  // Authenticate everything under /accounts. Webhook requests are
  // authenticated by the Meta HMAC instead.
  app.addHook("onRequest", async (request, reply) => {
    if (!request.url.startsWith("/accounts/")) return;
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

  app.get<{
    Querystring: Record<string, string | string[] | undefined>;
  }>("/webhook", async (request, reply) => {
    const mode = firstString(request.query["hub.mode"]);
    const token = firstString(request.query["hub.verify_token"]);
    const challenge = firstString(request.query["hub.challenge"]);

    if (mode !== "subscribe" || challenge === undefined) {
      throw new BadRequestError("invalid webhook verification request");
    }
    if (!manager.verifyWebhookToken(token)) {
      await reply.code(403).send({
        error: { code: "unauthorized", message: "invalid verify token" },
      });
      return;
    }
    await reply.type("text/plain").send(challenge);
  });

  app.post("/webhook", async (request, reply) => {
    const signed = request.signedAccountIds;
    if (signed === undefined || signed.size === 0) {
      throw new UnauthorizedError("invalid or missing webhook signature");
    }
    const result = await manager.handleWebhook(request.body, signed);
    await reply.send({ ok: true, ...result });
  });

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/start",
    async (request) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parseStartRequest(request.body, config);
      return manager.start(accountId, body);
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/login/start",
    async (request) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parseLoginBody(request.body, config);
      return manager.loginStart(accountId, body.credentials, body.source);
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/login/verify",
    async (request) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parseLoginBody(request.body, config);
      return manager.loginVerify(
        accountId,
        body.credentials,
        {
          ...(body.code === null ? {} : { code: body.code }),
          ...(body.password === null ? {} : { password: body.password }),
        },
        body.source,
      );
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/stop",
    async (request) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      return manager.stop(accountId);
    },
  );

  app.get<{ Params: AccountParams }>(
    "/accounts/:accountId/status",
    async (request) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      return manager.status(accountId);
    },
  );

  app.get<{
    Params: AccountParams;
    Querystring: Record<string, string | string[] | undefined>;
  }>("/accounts/:accountId/instagram/feed", async (request) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    const cursor = browseCursor(request.query["cursor"]);
    return manager.instagramFeed(accountId, cursor);
  });

  app.get<{
    Params: AccountParams;
    Querystring: Record<string, string | string[] | undefined>;
  }>("/accounts/:accountId/instagram/reels", async (request) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    const cursor = browseCursor(request.query["cursor"]);
    return manager.instagramReels(accountId, cursor);
  });

  app.get<{
    Params: AccountParams;
    Querystring: Record<string, string | string[] | undefined>;
  }>("/accounts/:accountId/instagram/stories", async (request) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    const rawUserPk = firstString(request.query["user_pk"]);
    if (rawUserPk !== undefined) {
      const userPk = normalizeInstagramUserPk(rawUserPk);
      if (userPk === null) {
        throw new BadRequestError("user_pk must be a numeric Instagram user pk");
      }
      const reel = await manager.instagramUserStory(accountId, userPk);
      if (reel === null) {
        throw new NotFoundError("Instagram story not found.");
      }
      return {
        status: "ok" as const,
        reel,
        fetched_at: new Date().toISOString(),
      };
    }
    return manager.instagramStories(accountId);
  });

  app.get<{
    Params: AccountParams;
    Querystring: Record<string, string | string[] | undefined>;
  }>("/accounts/:accountId/instagram/media", async (request) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    const shortcode = firstString(request.query["shortcode"]);
    if (
      shortcode === undefined ||
      shortcode.trim() === "" ||
      shortcodeToMediaPk(shortcode) === null
    ) {
      throw new BadRequestError(
        "shortcode must be a valid Instagram media code (5-32 characters)",
      );
    }
    const item = await manager.instagramMedia(accountId, shortcode);
    return { items: [item] };
  });

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/instagram/media/like",
    async (request) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parseInstagramMediaLikeRequest(request.body);
      return manager.likeInstagramMedia(
        accountId,
        body.media_id,
        body.liked,
      );
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/instagram/media/save",
    async (request) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parseInstagramMediaSaveRequest(request.body);
      return manager.saveInstagramMedia(
        accountId,
        body.media_id,
        body.saved,
      );
    },
  );

  app.get<{
    Params: AccountParams;
    Querystring: Record<string, string | string[] | undefined>;
  }>("/accounts/:accountId/instagram/media/comments", async (request) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    const query = parseInstagramCommentsQuery(request.query);
    return manager.instagramComments(accountId, query.media_id, query.cursor);
  });

  app.get<{
    Params: AccountParams;
    Querystring: Record<string, string | string[] | undefined>;
  }>("/accounts/:accountId/instagram/media/comments/replies", async (request) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    const query = parseInstagramCommentRepliesQuery(request.query);
    return manager.instagramCommentReplies(
      accountId,
      query.media_id,
      query.comment_id,
      query.cursor,
    );
  });

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/instagram/media/comments",
    async (request) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parseInstagramCommentRequest(request.body);
      return manager.postInstagramComment(accountId, body);
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/instagram/media/seen",
    async (request) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parseInstagramMediaSeenRequest(request.body);
      await manager.markInstagramReelsSeen(accountId, body.media_ids);
      return { ok: true };
    },
  );

  app.get<{
    Params: AccountParams;
    Querystring: Record<string, string | string[] | undefined>;
  }>("/accounts/:accountId/profile-picture", async (request) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    const remoteId = firstString(request.query["remote_id"]);
    if (
      remoteId === undefined ||
      remoteId.length === 0 ||
      remoteId.length > 256
    ) {
      throw new BadRequestError(
        "remote_id must be a non-empty string up to 256 characters",
      );
    }
    const url =
      firstString(request.query["size"]) === "full"
        ? await manager.fullProfilePicture(accountId, remoteId)
        : await manager.profilePicture(accountId, remoteId);
    return { remote_id: remoteId, url };
  });

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/send",
    async (request) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parseSendRequest(request.body);
      return manager.send(accountId, body);
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/edit",
    async (request, reply) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parseEditRequest(request.body);
      await manager.edit(accountId, body);
      await reply.send({ status: "ok" });
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/delete",
    async (request, reply) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parseDeleteRequest(request.body);
      await manager.delete(accountId, body);
      await reply.send({ status: "ok" });
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/leave",
    async (request, reply) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parseLeaveRequest(request.body);
      await manager.leave(accountId, body);
      await reply.send({ status: "ok" });
    },
  );

  app.get<{
    Params: AccountParams;
    Querystring: Record<string, string | string[] | undefined>;
  }>("/accounts/:accountId/directory/search", async (request) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    const { query, limit } = parseDirectorySearchQuery(request.query);
    const contacts = await manager.searchDirectory(accountId, query, limit);
    return { status: "ok", contacts };
  });

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/chats/direct",
    async (request, reply) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parseDirectChatRequest(request.body);
      const result = await manager.resolveDirectChat(accountId, body);
      request.log.info(
        { accountId, found: result.chat.remote_id !== "" },
        "chat direct resolve",
      );
      await reply.send({ status: "ok", ...result });
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/chats/mute",
    async (request, reply) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parseMuteRequest(request.body);
      const result = await manager.mute(accountId, body);
      request.log.info(
        {
          accountId,
          muted: body.muted,
          mode: body.mode ?? null,
          seconds: body.seconds ?? null,
          applied: result.applied,
          reason: result.reason ?? null,
        },
        "chat mute",
      );
      await reply.send({ status: "ok", ...result });
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/read",
    async (request, reply) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parseReadRequest(request.body);
      await manager.read(accountId, body);
      await reply.send({ status: "ok" });
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/typing",
    async (request, reply) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parseTypingRequest(request.body);
      await manager.typing(accountId, body);
      await reply.send({ status: "ok" });
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/react",
    async (request, reply) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parseReactRequest(request.body);
      await manager.react(accountId, body);
      await reply.send({ status: "ok" });
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/vote",
    async (request, reply) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parseVoteRequest(request.body);
      const result = await manager.vote(accountId, body);
      await reply.send({ ok: true, ...result });
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/poll/close",
    async (request, reply) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parsePollCloseRequest(request.body);
      const result = await manager.closePoll(accountId, body);
      await reply.send({ ok: true, ...result });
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

  app.addHook("onClose", async () => {
    await manager.shutdown();
  });

  return app;
}

export type BridgeRequest = FastifyRequest<{ Params: AccountParams }>;

const MAX_BROWSE_CURSOR_LENGTH = 1_024;

/**
 * Cursors are opaque Instagram `max_id` values; only the length is checked so
 * the bridge never forwards an unbounded query string to Instagram.
 */
function browseCursor(value: string | string[] | undefined): string | null {
  const raw = firstString(value);
  if (raw === undefined || raw.trim() === "") return null;
  if (raw.length > MAX_BROWSE_CURSOR_LENGTH) {
    throw new BadRequestError("cursor is too long");
  }
  return raw;
}
