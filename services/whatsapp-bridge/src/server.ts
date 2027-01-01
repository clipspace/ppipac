import Fastify, {
  LogController,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from "fastify";

import { headerValue, verifyBridgeToken } from "./auth.js";
import type { BridgeConfig } from "./config.js";
import { BadRequestError, BridgeError, InvalidRequestError } from "./errors.js";
import type { LoggerLike } from "./events.js";
import type { ServerClient } from "./server-client.js";
import { SessionManager } from "./sessions/manager.js";
import {
  SERVICE_NAME,
  SERVICE_VERSION,
  type DeleteRequest,
  type DirectChatRequest,
  type DirectChatResult,
  type DirectoryContact,
  type EditRequest,
  type GroupDescriptionRequest,
  type GroupLeaveRequest,
  type GroupParticipantAction,
  type GroupParticipantsRequest,
  type GroupSettingsRequest,
  type GroupSubjectRequest,
  type MediaKind,
  type MuteMode,
  type MuteRequest,
  type PinRequest,
  type PollCloseRequest,
  type PollInputOption,
  type ReactRequest,
  type ReadRequest,
  type SendMediaInput,
  type SendPollInput,
  type SendReplySnapshot,
  type SendRequest,
  type StartSessionRequest,
  type TypingRequest,
  type VoteRequest,
} from "./types.js";
import { assertAllowedBridgeUrl } from "./urls.js";
import {
  isRecord,
  optionalBoolean,
  optionalString,
  optionalStringArray,
  parseHttpUrl,
  requireBoolean,
  requireRecord,
  requireString,
  requireUuid,
} from "./validation.js";
import type { WhatsAppAdapter } from "./whatsapp/adapter.js";
import { isWhatsAppJid } from "./whatsapp/normalize.js";
import {
  normalizeQuoteJid,
  normalizeQuoteStanzaId,
} from "./whatsapp/quote-context.js";

export { SERVICE_NAME, SERVICE_VERSION };

interface SessionParams {
  userId: string;
}

interface AccountParams {
  accountId: string;
}

const MEDIA_KINDS: readonly string[] = [
  "image",
  "video",
  "audio",
  "voice",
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

    request.log.error(
      { code: (error as { code?: unknown }).code ?? "unknown" },
      "unhandled whatsapp-bridge error",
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
    protocol: "internal; see docs/API.md",
  }));

  // Runs before content-type parsing, so an unauthenticated caller cannot make
  // the bridge allocate or parse a request body. Fail closed when the expected
  // token is empty.
  app.addHook("onRequest", async (request, reply) => {
    if (
      !request.url.startsWith("/sessions/") &&
      !request.url.startsWith("/accounts/")
    ) {
      return;
    }
    const token = headerValue(request.headers["x-bridge-token"]);
    if (!verifyBridgeToken(token, config.bridgeToken)) {
      return reply.code(401).send({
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
      const body = parseStartRequest(request.body, config);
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

  // Pairing lifecycle: snapshot for WS/REST replay, explicit refresh on the
  // live socket, event replay without reconnect, and abandon (stop the
  // unfinished pairing socket without touching a linked account).
  app.get<{ Params: SessionParams }>(
    "/sessions/:userId/pairing",
    async (request) => {
      const userId = requireUuid(request.params.userId, "userId");
      return manager.getPairingState(userId);
    },
  );

  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/pairing/refresh",
    async (request) => {
      const userId = requireUuid(request.params.userId, "userId");
      const body = parsePairingRefreshRequest(request.body);
      const state = await manager.refreshPairing(userId, body);
      request.log.info(
        { userId, phase: state.phase, can_refresh: state.can_refresh },
        "pairing refresh",
      );
      return state;
    },
  );

  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/pairing/replay",
    async (request) => {
      const userId = requireUuid(request.params.userId, "userId");
      return manager.replayPairing(userId);
    },
  );

  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/pairing/abandon",
    async (request) => {
      const userId = requireUuid(request.params.userId, "userId");
      const state = await manager.abandonPairing(userId);
      request.log.info({ userId, phase: state.phase }, "pairing abandon");
      return state;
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
    "/sessions/:userId/chats/mute",
    async (request, reply) => {
      const userId = requireUuid(request.params.userId, "userId");
      const body = parseMuteRequest(request.body);
      const result = await manager.mute(userId, body);
      request.log.info(
        {
          userId,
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
    "/accounts/:accountId/chats/mute",
    async (request, reply) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parseMuteRequest(request.body);
      const result = await manager.muteAccount(accountId, body);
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

  app.get<{
    Params: SessionParams;
    Querystring: Record<string, string | string[] | undefined>;
  }>("/sessions/:userId/directory/search", async (request) => {
    const userId = requireUuid(request.params.userId, "userId");
    const { query, limit } = parseDirectorySearchQuery(request.query);
    const contacts = await manager.searchDirectory(userId, query, limit);
    return { status: "ok", contacts };
  });

  app.get<{
    Params: AccountParams;
    Querystring: Record<string, string | string[] | undefined>;
  }>("/accounts/:accountId/directory/search", async (request) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    const { query, limit } = parseDirectorySearchQuery(request.query);
    const contacts = await manager.searchDirectoryAccount(
      accountId,
      query,
      limit,
    );
    return { status: "ok", contacts };
  });

  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/chats/direct",
    async (request, reply) => {
      const userId = requireUuid(request.params.userId, "userId");
      const body = parseDirectChatRequest(request.body);
      const result = await manager.resolveDirectChat(userId, body);
      request.log.info(
        { userId, found: result.chat.remote_id !== "" },
        "chat direct resolve",
      );
      await reply.send({ status: "ok", ...result });
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/chats/direct",
    async (request, reply) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parseDirectChatRequest(request.body);
      const result = await manager.resolveDirectChatAccount(accountId, body);
      request.log.info(
        { accountId, found: result.chat.remote_id !== "" },
        "chat direct resolve",
      );
      await reply.send({ status: "ok", ...result });
    },
  );

  app.get<{ Params: SessionParams }>(
    "/sessions/:userId/groups/metadata",
    async (request) => {
      const userId = requireUuid(request.params.userId, "userId");
      const query = request.query as Record<string, unknown>;
      const groupId = requireString(query, "group_id", 256);
      return manager.groupMetadata(userId, groupId);
    },
  );

  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/groups/subject",
    async (request) => {
      const userId = requireUuid(request.params.userId, "userId");
      const body = parseGroupSubjectRequest(request.body);
      return manager.updateGroupSubject(userId, body);
    },
  );

  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/groups/description",
    async (request) => {
      const userId = requireUuid(request.params.userId, "userId");
      const body = parseGroupDescriptionRequest(request.body);
      return manager.updateGroupDescription(userId, body);
    },
  );

  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/groups/participants",
    async (request) => {
      const userId = requireUuid(request.params.userId, "userId");
      const body = parseGroupParticipantsRequest(request.body);
      return manager.updateGroupParticipants(userId, body);
    },
  );

  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/groups/settings",
    async (request) => {
      const userId = requireUuid(request.params.userId, "userId");
      const body = parseGroupSettingsRequest(request.body);
      return manager.updateGroupSettings(userId, body);
    },
  );

  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/groups/leave",
    async (request, reply) => {
      const userId = requireUuid(request.params.userId, "userId");
      const body = parseGroupLeaveRequest(request.body);
      await manager.leaveGroup(userId, body);
      await reply.send({ status: "ok" });
    },
  );

  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/messages/react",
    async (request, reply) => {
      const userId = requireUuid(request.params.userId, "userId");
      const body = parseReactRequest(request.body);
      await manager.react(userId, body);
      await reply.send({ status: "ok" });
    },
  );

  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/messages/pin",
    async (request, reply) => {
      const userId = requireUuid(request.params.userId, "userId");
      const body = parsePinRequest(request.body);
      await manager.pin(userId, body);
      await reply.send({
        status: "ok",
        remote_id: body.remote_id,
        message_remote_id: body.message_remote_id,
        pinned: body.pinned,
      });
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/messages/pin",
    async (request, reply) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parsePinRequest(request.body);
      await manager.pinAccount(accountId, body);
      await reply.send({
        status: "ok",
        remote_id: body.remote_id,
        message_remote_id: body.message_remote_id,
        pinned: body.pinned,
      });
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/pin",
    async (request, reply) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parsePinRequest(request.body);
      await manager.pinAccount(accountId, body);
      await reply.send({
        status: "ok",
        remote_id: body.remote_id,
        message_remote_id: body.message_remote_id,
        pinned: body.pinned,
      });
    },
  );

  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/messages/vote",
    async (request, reply) => {
      const userId = requireUuid(request.params.userId, "userId");
      const body = parseVoteRequest(request.body);
      await manager.vote(userId, body);
      await reply.send({ status: "ok" });
    },
  );

  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/messages/poll/close",
    async (request, reply) => {
      const userId = requireUuid(request.params.userId, "userId");
      const body = parsePollCloseRequest(request.body);
      await manager.closePoll(userId, body);
      await reply.send({ status: "ok" });
    },
  );

  app.get<{ Params: SessionParams }>(
    "/sessions/:userId/profile-picture",
    async (request) => {
      const userId = requireUuid(request.params.userId, "userId");
      const query = request.query as Record<string, unknown>;
      const remoteId = requireString(query, "remote_id", 256);
      if (!isWhatsAppJid(remoteId)) {
        throw new InvalidRequestError("remote_id must be a WhatsApp JID");
      }
      const url = await manager.profilePicture(userId, remoteId);
      return { remote_id: remoteId, url };
    },
  );

  app.post<{ Params: SessionParams }>(
    "/sessions/:userId/media/backfill",
    async (request, reply) => {
      const userId = requireUuid(request.params.userId, "userId");
      const body = request.body ?? {};
      const limit =
        isRecord(body) && body["limit"] !== undefined
          ? Number(body["limit"])
          : undefined;
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
        throw new BadRequestError("limit must be a positive integer");
      }
      const report = await manager.backfillMedia(
        userId,
        limit === undefined ? {} : { limit },
      );
      request.log.info(
        {
          userId,
          processed: report.processed,
          attached: report.attached,
          requested: report.requested,
          failed: report.failed,
          stopped: report.stopped,
        },
        "media backfill",
      );
      return report;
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

function parsePairingRefreshRequest(
  body: unknown,
): { phoneNumber?: string } {
  if (body === undefined || body === null) return {};
  const record = requireRecord(body);
  const rawPhone = optionalString(record, "phone_number", 32);
  if (rawPhone === null) return {};
  const phone = rawPhone.replace(/\D/g, "");
  if (phone.length < 8 || phone.length > 15) {
    throw new BadRequestError(
      "phone_number must be a full international number, digits only",
    );
  }
  return { phoneNumber: phone };
}

function parseStartRequest(
  body: unknown,
  config: BridgeConfig,
): StartSessionRequest {
  const record = requireRecord(body);
  const eventUrl = parseHttpUrl(record["event_url"], "event_url");
  const internalBaseUrl = parseHttpUrl(
    record["internal_base_url"],
    "internal_base_url",
  );
  // Reject external sinks before any credential/token is used. Loopback is
  // always allowed; everything else must be an explicitly configured origin.
  assertAllowedBridgeUrl(
    eventUrl,
    "event_url",
    config.allowedOrigins,
  );
  assertAllowedBridgeUrl(
    internalBaseUrl,
    "internal_base_url",
    config.allowedOrigins,
  );
  const rawPhone = optionalString(record, "phone_number", 32);
  const phone =
    rawPhone === null ? undefined : rawPhone.replace(/\D/g, "");
  if (phone !== undefined && (phone.length < 8 || phone.length > 15)) {
    throw new BadRequestError(
      "phone_number must be a full international number, digits only",
    );
  }
  const replace = optionalBoolean(record, "replace", false);

  return {
    event_url: eventUrl,
    internal_base_url: internalBaseUrl,
    ...(phone === undefined ? {} : { phone_number: phone }),
    ...(replace ? { replace: true } : {}),
  };
}

function parseSendRequest(body: unknown): SendRequest {
  const record = requireRecord(body);
  const media = parseSendMedia(record["media"]);
  const poll = parseSendPoll(record["poll"]);
  const text = optionalString(record, "text", 65_536);
  if (media !== null && poll !== null) {
    throw new BadRequestError("media and poll are mutually exclusive");
  }
  if (text === null && media === null && poll === null) {
    throw new BadRequestError("text, media, or poll is required");
  }
  const replyToChatRemoteId = optionalAliasedString(
    record,
    ["reply_to_chat_remote_id", "replyToChatRemoteId", "reply_to_chat_jid", "replyToChatJid"],
    256,
  );
  const replyToParticipant = optionalAliasedString(
    record,
    [
      "reply_to_participant",
      "replyToParticipant",
      "reply_to_participant_remote_id",
      "replyToParticipantRemoteId",
    ],
    256,
  );
  const replyToSnapshot = parseSendReplySnapshot(
    firstAliasedValue(record, ["reply_to_snapshot", "replyToSnapshot"]),
  );
  const replyToFromMe = optionalAliasedBoolean(record, [
    "reply_to_from_me",
    "replyToFromMe",
  ]);
  const replyToRemoteId = optionalAliasedString(
    record,
    ["reply_to_remote_id", "replyToRemoteId"],
    256,
  );
  if (replyToChatRemoteId !== null) {
    if (normalizeQuoteJid(replyToChatRemoteId) === null) {
      throw new BadRequestError(
        "reply_to_chat_remote_id is not a valid WhatsApp JID",
      );
    }
    if (
      replyToRemoteId !== null &&
      normalizeQuoteStanzaId(replyToRemoteId) === null
    ) {
      throw new BadRequestError(
        "reply_to_remote_id is not a valid stanza id",
      );
    }
  }
  return {
    remote_id: requireString(record, "remote_id", 256),
    text,
    reply_to_remote_id: replyToRemoteId,
    ...(replyToChatRemoteId === null
      ? {}
      : { reply_to_chat_remote_id: replyToChatRemoteId }),
    ...(replyToParticipant === null
      ? {}
      : { reply_to_participant: replyToParticipant }),
    ...(replyToSnapshot === null
      ? {}
      : { reply_to_snapshot: replyToSnapshot }),
    ...(replyToFromMe === null ? {} : { reply_to_from_me: replyToFromMe }),
    view_once: optionalBoolean(record, "view_once", false),
    media,
    poll,
    // WhatsApp groups can hold over 1024 people, so the old 64-item cap would
    // drop the tail of a mention-all send. 2048 leaves headroom above the
    // protocol maximum. Each JID is still bounded by `optionalStringArray`.
    mentions: optionalStringArray(record, "mentions", 2_048),
    // Baileys uses this to set nonJidMentions=1 alongside the mention list.
    mention_all: optionalBoolean(record, "mention_all", false),
    // Sender idempotency key, bounded like the server-side API key.
    client_id: optionalString(record, "client_id", 200),
  };
}

function firstAliasedValue(
  record: Record<string, unknown>,
  keys: readonly string[],
): unknown {
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

function optionalAliasedString(
  record: Record<string, unknown>,
  keys: readonly string[],
  maxLength = 4096,
): string | null {
  const value = firstAliasedValue(record, keys);
  if (value === undefined) return null;
  if (typeof value !== "string") {
    throw new BadRequestError(`${keys[0]} must be a string or null`);
  }
  if (value.length > maxLength) {
    throw new BadRequestError(`${keys[0]} is too long`);
  }
  return value.trim() === "" ? null : value.trim();
}

function optionalAliasedBoolean(
  record: Record<string, unknown>,
  keys: readonly string[],
): boolean | null {
  const value = firstAliasedValue(record, keys);
  if (value === undefined) return null;
  if (typeof value !== "boolean") {
    throw new BadRequestError(`${keys[0]} must be a boolean or null`);
  }
  return value;
}

function snapshotString(
  record: Record<string, unknown>,
  keys: readonly string[],
  maxLength: number,
): string | null {
  const value = firstAliasedValue(record, keys);
  if (value === undefined) return null;
  if (typeof value !== "string") {
    throw new BadRequestError(
      `reply_to_snapshot.${keys[0]} must be a string or null`,
    );
  }
  if (value.length > maxLength) {
    throw new BadRequestError(`reply_to_snapshot.${keys[0]} is too long`);
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function snapshotBoolean(
  record: Record<string, unknown>,
  keys: readonly string[],
): boolean | null {
  const value = firstAliasedValue(record, keys);
  if (value === undefined) return null;
  if (typeof value !== "boolean") {
    throw new BadRequestError(
      `reply_to_snapshot.${keys[0]} must be a boolean or null`,
    );
  }
  return value;
}

function parseSendReplySnapshot(value: unknown): SendReplySnapshot | null {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) {
    throw new BadRequestError("reply_to_snapshot must be an object or null");
  }
  const remoteId = snapshotString(value, ["remote_id", "remoteId"], 256);
  const senderRemoteId = snapshotString(
    value,
    ["sender_remote_id", "senderRemoteId"],
    256,
  );
  const senderName = snapshotString(
    value,
    ["sender_name", "senderName"],
    128,
  );
  const kind = snapshotString(value, ["kind"], 32);
  const textSnippet = snapshotString(
    value,
    ["text_snippet", "textSnippet"],
    65_536,
  );
  const text = snapshotString(value, ["text", "caption"], 65_536);
  const mediaKind = snapshotString(
    value,
    ["media_kind", "mediaKind"],
    32,
  );
  const mediaMimeType = snapshotString(
    value,
    ["media_mime_type", "mediaMimeType", "mime_type", "mimeType"],
    128,
  );
  const viewOnce = snapshotBoolean(value, ["view_once", "viewOnce"]);
  const deleted = snapshotBoolean(value, ["deleted"]);
  const fromMe = snapshotBoolean(value, ["from_me", "fromMe"]);
  return {
    ...(remoteId === null ? {} : { remote_id: remoteId }),
    ...(senderRemoteId === null
      ? {}
      : { sender_remote_id: senderRemoteId }),
    ...(senderName === null ? {} : { sender_name: senderName }),
    ...(kind === null ? {} : { kind }),
    ...(textSnippet === null ? {} : { text_snippet: textSnippet }),
    ...(text === null ? {} : { text }),
    ...(mediaKind === null ? {} : { media_kind: mediaKind }),
    ...(mediaMimeType === null
      ? {}
      : { media_mime_type: mediaMimeType }),
    ...(viewOnce === null ? {} : { view_once: viewOnce }),
    ...(deleted === null ? {} : { deleted }),
    ...(fromMe === null ? {} : { from_me: fromMe }),
  };
}

function parseSendMedia(value: unknown): SendMediaInput | null {
  if (value === undefined || value === null) return null;
  const record = requireRecord(value);
  const rawKind = requireString(record, "kind", 32);
  if (!MEDIA_KINDS.includes(rawKind)) {
    throw new BadRequestError(
      `kind must be one of: ${MEDIA_KINDS.join(", ")}`,
    );
  }
  // WhatsApp has one audio attachment type; a voice note is the same upload
  // with the push-to-talk flag set. Older servers sent `kind: "voice"`, the
  // current contract sends `kind: "audio"` plus `voice_note: true`.
  const voiceKind = rawKind === "voice";
  const duration = record["duration_ms"];
  if (
    duration !== undefined &&
    duration !== null &&
    (typeof duration !== "number" || !Number.isFinite(duration) || duration < 0)
  ) {
    throw new BadRequestError("duration_ms must be a non-negative number");
  }
  return {
    id: requireString(record, "id", 256),
    kind: (voiceKind ? "audio" : rawKind) as MediaKind,
    mime_type: requireString(record, "mime_type", 256),
    file_name: optionalString(record, "file_name", 1_024),
    view_once: optionalBoolean(record, "view_once", false),
    voice_note: voiceKind || optionalBoolean(record, "voice_note", false),
    duration_ms: typeof duration === "number" ? duration : null,
  };
}

function parseSendPoll(value: unknown): SendPollInput | null {
  if (value === undefined || value === null) return null;
  const record = requireRecord(value);
  const question = requireString(record, "question", 2_000);
  const rawOptions = record["options"];
  if (!Array.isArray(rawOptions) || rawOptions.length < 2 || rawOptions.length > 10) {
    throw new BadRequestError("poll.options must contain 2-10 options");
  }
  const options: Array<string | PollInputOption> = rawOptions.map((option) => {
    if (typeof option === "string") {
      if (option.length === 0 || option.length > 300) {
        throw new BadRequestError("poll options must be 1-300 characters");
      }
      return option;
    }
    if (!isRecord(option)) {
      throw new BadRequestError("poll options must be strings or {id,text} objects");
    }
    const text = requireString(option, "text", 300);
    const id = optionalString(option, "id", 128);
    return id === null ? { text } : { id, text };
  });

  const expiresAt = optionalString(record, "expires_at", 64);
  if (expiresAt !== null && Number.isNaN(Date.parse(expiresAt))) {
    throw new BadRequestError("expires_at must be an RFC 3339 timestamp");
  }
  const id = optionalString(record, "id", 128);

  return {
    ...(id !== null ? { id } : {}),
    question,
    options,
    multiple: optionalBoolean(record, "multiple", false),
    anonymous: optionalBoolean(record, "anonymous", false),
    expires_at: expiresAt,
  };
}

function parseReactRequest(body: unknown): ReactRequest {
  const record = requireRecord(body);
  const emoji = record["emoji"];
  if (typeof emoji !== "string" || emoji.length > 64) {
    throw new BadRequestError("emoji must be a string of at most 64 characters");
  }
  return {
    remote_id: requireString(record, "remote_id", 256),
    message_remote_id: requireString(record, "message_remote_id", 256),
    emoji,
    // The server sends `remove` for an un-react; older servers omit it.
    remove: optionalBoolean(record, "remove", false),
  };
}

const PIN_DURATIONS = [86400, 604800, 2592000] as const;

export function parsePinRequest(body: unknown): PinRequest {
  const record = requireRecord(body);
  const remoteId = requireString(record, "remote_id", 256);
  if (!isWhatsAppJid(remoteId)) {
    throw new BadRequestError("remote_id must be a WhatsApp JID");
  }
  const messageRemoteId = requireString(record, "message_remote_id", 256);
  const pinned = requireBoolean(record, "pinned");

  let duration: PinRequest["duration_seconds"];
  const rawDuration = record["duration_seconds"];
  if (rawDuration !== undefined && rawDuration !== null) {
    if (
      typeof rawDuration !== "number" ||
      !(PIN_DURATIONS as readonly number[]).includes(rawDuration)
    ) {
      throw new BadRequestError(
        "duration_seconds must be one of 86400, 604800, or 2592000",
      );
    }
    duration = rawDuration as 86400 | 604800 | 2592000;
  } else if (pinned) {
    duration = 604800;
  }

  let senderRemoteId: string | undefined;
  const rawSender = record["sender_remote_id"];
  if (rawSender !== undefined && rawSender !== null) {
    if (
      typeof rawSender !== "string" ||
      rawSender.trim() === "" ||
      rawSender.length > 256 ||
      !isWhatsAppJid(rawSender)
    ) {
      throw new BadRequestError(
        "sender_remote_id must be a WhatsApp JID",
      );
    }
    senderRemoteId = rawSender;
  }

  let fromMe: boolean | undefined;
  const rawFromMe = record["from_me"];
  if (rawFromMe !== undefined && rawFromMe !== null) {
    if (typeof rawFromMe !== "boolean") {
      throw new BadRequestError("from_me must be a boolean");
    }
    fromMe = rawFromMe;
  }

  return {
    remote_id: remoteId,
    message_remote_id: messageRemoteId,
    pinned,
    ...(duration === undefined ? {} : { duration_seconds: duration }),
    ...(senderRemoteId === undefined
      ? {}
      : { sender_remote_id: senderRemoteId }),
    ...(fromMe === undefined ? {} : { from_me: fromMe }),
  };
}

function parseVoteRequest(body: unknown): VoteRequest {
  const record = requireRecord(body);
  const rawIds = record["option_ids"];
  // An empty list is a retraction: WhatsApp lets a voter take their choice
  // back, and the wire format for it is a ballot with no selected options.
  if (!Array.isArray(rawIds) || rawIds.length > 10) {
    throw new BadRequestError("option_ids must contain 0-10 strings");
  }
  const optionIds = rawIds.map((value) => {
    if (typeof value !== "string" || value.length === 0 || value.length > 128) {
      throw new BadRequestError("option_ids must contain non-empty strings");
    }
    return value;
  });
  let optionTexts: string[] = [];
  const rawTexts = record["option_texts"];
  if (rawTexts !== undefined) {
    if (
      !Array.isArray(rawTexts) ||
      rawTexts.length !== optionIds.length ||
      rawTexts.some(
        (value) => typeof value !== "string" || value.length === 0 || value.length > 300,
      )
    ) {
      throw new BadRequestError("option_texts must match option_ids");
    }
    optionTexts = rawTexts as string[];
  }
  const pollTimestamp = record["poll_timestamp_ms"];
  if (
    pollTimestamp !== undefined &&
    pollTimestamp !== null &&
    (typeof pollTimestamp !== "number" ||
      !Number.isFinite(pollTimestamp) ||
      pollTimestamp <= 0)
  ) {
    throw new BadRequestError("poll_timestamp_ms must be a positive number");
  }
  return {
    remote_id: requireString(record, "remote_id", 256),
    message_remote_id: requireString(record, "message_remote_id", 256),
    option_ids: optionIds,
    ...(optionTexts.length > 0 ? { option_texts: optionTexts } : {}),
    ...(typeof pollTimestamp === "number"
      ? { poll_timestamp_ms: pollTimestamp }
      : {}),
    poll_id: optionalString(record, "poll_id", 128),
  };
}

function parsePollCloseRequest(body: unknown): PollCloseRequest {
  const record = requireRecord(body);
  return {
    remote_id: requireString(record, "remote_id", 256),
    message_remote_id: requireString(record, "message_remote_id", 256),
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

const MUTE_MODES: readonly MuteMode[] = ["all", "mentions", "none"];

function parseMuteMode(value: unknown): MuteMode | undefined {
  if (value === undefined || value === null) return undefined;
  if (
    typeof value !== "string" ||
    !MUTE_MODES.includes(value as MuteMode)
  ) {
    throw new BadRequestError("mode must be all, mentions, or none");
  }
  return value as MuteMode;
}

/**
 * `chat_id` is the remote JID. `mode` is optional: `all` unmutes, `none`
 * mutes (optionally bounded by `seconds`), and `mentions` is accepted here but
 * reported as unsupported by the adapter because WhatsApp has no such state.
 * Older callers that send only `muted` keep the mute/unmute mapping. When
 * both are present, `mode` wins.
 */
export function parseMuteRequest(body: unknown): MuteRequest {
  const record = requireRecord(body);
  const mode = parseMuteMode(record["mode"]);
  const rawMuted = record["muted"];
  if (rawMuted !== undefined && typeof rawMuted !== "boolean") {
    throw new BadRequestError("muted must be a boolean");
  }
  let muted: boolean;
  if (mode === "all") {
    muted = false;
  } else if (mode === "none") {
    muted = true;
  } else if (mode === "mentions") {
    muted = typeof rawMuted === "boolean" ? rawMuted : true;
  } else {
    if (typeof rawMuted !== "boolean") {
      throw new BadRequestError("muted must be a boolean");
    }
    muted = rawMuted;
  }
  const rawSeconds = record["seconds"];
  let seconds: number | undefined;
  if (rawSeconds !== undefined) {
    if (
      typeof rawSeconds !== "number" ||
      !Number.isSafeInteger(rawSeconds) ||
      rawSeconds < 1
    ) {
      throw new BadRequestError("seconds must be a positive integer");
    }
    seconds = rawSeconds;
  }
  if (!muted && seconds !== undefined) {
    throw new BadRequestError("seconds is only valid when muting");
  }
  return {
    chat_id: requireString(record, "chat_id", 256),
    muted,
    ...(seconds === undefined ? {} : { seconds }),
    ...(mode === undefined ? {} : { mode }),
  };
}

/* ------------------------------------------------------------------------- */
/* Directory search and direct chat parsing                                  */
/* ------------------------------------------------------------------------- */

export const DIRECTORY_DEFAULT_LIMIT = 20;
export const DIRECTORY_MAX_LIMIT = 50;
const DIRECTORY_QUERY_MAX_LENGTH = 256;

function firstQueryString(value: unknown): string | undefined | null {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    const first = value[0];
    return typeof first === "string" ? first : null;
  }
  if (value === undefined) return undefined;
  return null;
}

export function parseDirectorySearchQuery(
  raw: unknown,
): { query: string; limit: number } {
  const record =
    typeof raw === "object" && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const rawQuery = firstQueryString(record["q"]);
  if (rawQuery === null) {
    throw new InvalidRequestError("q must be a string");
  }
  const query = (rawQuery ?? "").trim();
  if (query.length > DIRECTORY_QUERY_MAX_LENGTH) {
    throw new InvalidRequestError("q is too long");
  }
  const rawLimit = firstQueryString(record["limit"]);
  if (rawLimit === null) {
    throw new InvalidRequestError("limit must be an integer between 1 and 50");
  }
  let limit = DIRECTORY_DEFAULT_LIMIT;
  if (rawLimit !== undefined && rawLimit.trim() !== "") {
    if (!/^\d+$/.test(rawLimit.trim())) {
      throw new InvalidRequestError("limit must be an integer between 1 and 50");
    }
    const parsed = Number(rawLimit.trim());
    if (
      !Number.isSafeInteger(parsed) ||
      parsed < 1 ||
      parsed > DIRECTORY_MAX_LIMIT
    ) {
      throw new InvalidRequestError("limit must be an integer between 1 and 50");
    }
    limit = parsed;
  }
  return { query, limit };
}

export function parseDirectChatRequest(body: unknown): DirectChatRequest {
  if (
    typeof body !== "object" ||
    body === null ||
    Array.isArray(body)
  ) {
    throw new InvalidRequestError("request body must be a JSON object");
  }
  const record = body as Record<string, unknown>;
  const readOptional = (
    field: string,
    maxLength: number,
  ): string | undefined => {
    const value = record[field];
    if (value === undefined || value === null) return undefined;
    if (typeof value !== "string") {
      throw new InvalidRequestError(`${field} must be a string or null`);
    }
    if (value.length > maxLength) {
      throw new InvalidRequestError(`${field} is too long`);
    }
    const trimmed = value.trim();
    return trimmed === "" ? undefined : trimmed;
  };
  const remoteId = readOptional("remote_id", 512);
  const userId = readOptional("user_id", 512);
  const username = readOptional("username", 256);
  const phone = readOptional("phone", 64);
  const title = readOptional("title", 512);
  if (
    remoteId === undefined &&
    userId === undefined &&
    username === undefined &&
    phone === undefined
  ) {
    throw new InvalidRequestError(
      "one of remote_id, user_id, username, or phone is required",
    );
  }
  if (
    phone !== undefined &&
    (remoteId !== undefined || userId !== undefined || username !== undefined)
  ) {
    throw new InvalidRequestError(
      "phone cannot be combined with remote_id, user_id, or username",
    );
  }
  return {
    ...(remoteId === undefined ? {} : { remote_id: remoteId }),
    ...(userId === undefined ? {} : { user_id: userId }),
    ...(username === undefined ? {} : { username }),
    ...(phone === undefined ? {} : { phone }),
    ...(title === undefined ? {} : { title }),
  };
}

/* ------------------------------------------------------------------------- */
/* Group administration                                                      */
/* ------------------------------------------------------------------------- */

const GROUP_ACTIONS: readonly GroupParticipantAction[] = [
  "add",
  "remove",
  "promote",
  "demote",
];

function parseGroupSubjectRequest(body: unknown): GroupSubjectRequest {
  const record = requireRecord(body);
  return {
    group_id: requireString(record, "group_id", 256),
    subject: requireString(record, "subject", 512).trim(),
  };
}

function parseGroupDescriptionRequest(body: unknown): GroupDescriptionRequest {
  const record = requireRecord(body);
  const description = record["description"];
  // Empty is a real value here: it clears the description.
  if (typeof description !== "string" || description.length > 2_048) {
    throw new BadRequestError("description must be a string of at most 2048 characters");
  }
  return {
    group_id: requireString(record, "group_id", 256),
    description,
  };
}

function parseGroupParticipantsRequest(body: unknown): GroupParticipantsRequest {
  const record = requireRecord(body);
  const rawAction = requireString(record, "action", 32);
  if (!GROUP_ACTIONS.includes(rawAction as GroupParticipantAction)) {
    throw new BadRequestError(
      `action must be one of: ${GROUP_ACTIONS.join(", ")}`,
    );
  }
  const participants = optionalStringArray(record, "participants", 100, 256);
  if (participants.length === 0) {
    throw new BadRequestError("participants must not be empty");
  }
  return {
    group_id: requireString(record, "group_id", 256),
    participants,
    action: rawAction as GroupParticipantAction,
  };
}

function parseGroupSettingsRequest(body: unknown): GroupSettingsRequest {
  const record = requireRecord(body);
  const request: GroupSettingsRequest = {
    group_id: requireString(record, "group_id", 256),
  };
  const announcement = groupSetting(record, "announcement");
  const locked = groupSetting(record, "locked");
  const approvalRequired = groupSetting(record, "approval_required");
  if (
    announcement === undefined &&
    locked === undefined &&
    approvalRequired === undefined
  ) {
    throw new BadRequestError(
      "at least one of announcement, locked or approval_required is required",
    );
  }
  if (announcement !== undefined) request.announcement = announcement;
  if (locked !== undefined) request.locked = locked;
  if (approvalRequired !== undefined) {
    request.approval_required = approvalRequired;
  }
  return request;
}

function groupSetting(
  record: Record<string, unknown>,
  field: string,
): boolean | undefined {
  const value = record[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "boolean") {
    throw new BadRequestError(`${field} must be a boolean`);
  }
  return value;
}

function parseGroupLeaveRequest(body: unknown): GroupLeaveRequest {
  const record = requireRecord(body);
  return { group_id: requireString(record, "group_id", 256) };
}

/* ------------------------------------------------------------------------- */
/* Unused route helper types kept for Fastify generic readability             */
/* ------------------------------------------------------------------------- */

export type BridgeRequest = FastifyRequest<{ Params: SessionParams }>;
export type BridgeReply = FastifyReply;
