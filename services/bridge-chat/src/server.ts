import Fastify, {
  LogController,
  type FastifyInstance,
} from "fastify";

import { AccountManager } from "./accounts/manager.js";
import type { DiscordPasswordLoginManager } from "./accounts/discord-login.js";
import type { DiscordQrLoginManager } from "./accounts/discord-qr.js";
import { headerValue } from "./auth.js";
import type { BridgeConfig } from "./config.js";
import { BadRequestError, BridgeError } from "./errors.js";
import type { LoggerLike } from "./events.js";
import type { MediaClient } from "./media.js";
import type { ChatAdapter } from "./adapters/base.js";
import type { TelegramUserClientFactory } from "./adapters/telegram-user.js";
import {
  SERVICE_NAME,
  SERVICE_VERSION,
  type Source,
} from "./types.js";
import {
  parseDeleteRequest,
  parseDirectChatRequest,
  parseDirectorySearchQuery,
  parseEditRequest,
  parseLeaveRequest,
  parseLoginQrStartRequest,
  parseLoginStartRequest,
  parseLoginVerifyRequest,
  parseMuteRequest,
  parsePollCloseRequest,
  parseReactRequest,
  parseReadRequest,
  parseSendRequest,
  parseStartRequest,
  parseTypingRequest,
  parseVoteRequest,
  requireUuid,
} from "./validation.js";

export { SERVICE_NAME, SERVICE_VERSION };

interface AccountParams {
  accountId: string;
}

export interface BuildServerOptions {
  adapters?: Partial<Record<Source, ChatAdapter>>;
  media?: MediaClient;
  telegramUserClientFactory?: TelegramUserClientFactory;
  /** Test seams for the Discord password and QR sign-in flows. */
  discordLogin?: DiscordPasswordLoginManager;
  discordQr?: DiscordQrLoginManager;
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

  const manager = new AccountManager({
    config,
    logger: app.log as unknown as LoggerLike,
    ...(options.adapters !== undefined ? { adapters: options.adapters } : {}),
    ...(options.media !== undefined ? { media: options.media } : {}),
    ...(options.telegramUserClientFactory !== undefined
      ? { telegramUserClientFactory: options.telegramUserClientFactory }
      : {}),
    ...(options.discordLogin !== undefined ? { discordLogin: options.discordLogin } : {}),
    ...(options.discordQr !== undefined ? { discordQr: options.discordQr } : {}),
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
      { error: error instanceof Error ? error.name : "unknown" },
      "unhandled bridge-chat error",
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
    mock: config.mockBridges,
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
      return manager.start(accountId, parseStartRequest(request.body));
    },
  );

  app.post<{ Params: AccountParams }>("/accounts/:accountId/stop", async (request) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    return manager.stop(accountId);
  });

  // Beeper-style interactive sign-in. Split into two calls so no route ever
  // accepts a code and a password together with an authenticated session.
  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/login/start",
    async (request) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const parsed = parseLoginStartRequest(request.body);
      return manager.loginStart(accountId, parsed.credentials, parsed.source);
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/login/verify",
    async (request) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const parsed = parseLoginVerifyRequest(request.body);
      return manager.loginVerify(
        accountId,
        parsed.credentials,
        {
          ...(parsed.code !== undefined ? { code: parsed.code } : {}),
          ...(parsed.password !== undefined ? { password: parsed.password } : {}),
          ...(parsed.captcha !== undefined ? { captcha: parsed.captcha } : {}),
        },
        parsed.source,
      );
    },
  );

  // Discord QR sign-in: the client renders `qr`, polls the same path for the
  // result, and the bridge keeps the user token in memory until it is collected.
  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/login/qr",
    async (request) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const parsed = parseLoginQrStartRequest(request.body);
      return manager.loginQrStart(accountId, parsed.source);
    },
  );

  app.get<{ Params: AccountParams }>("/accounts/:accountId/login/qr", async (request) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    return manager.loginQrStatus(accountId);
  });

  app.get<{ Params: AccountParams }>("/accounts/:accountId/status", async (request) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    return manager.status(accountId);
  });

  app.post<{ Params: AccountParams }>("/accounts/:accountId/send", async (request) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    return manager.send(accountId, parseSendRequest(request.body));
  });

  app.post<{ Params: AccountParams }>("/accounts/:accountId/edit", async (request, reply) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    await manager.edit(accountId, parseEditRequest(request.body));
    await reply.send({ status: "ok" });
  });

  app.post<{ Params: AccountParams }>("/accounts/:accountId/delete", async (request, reply) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    await manager.delete(accountId, parseDeleteRequest(request.body));
    await reply.send({ status: "ok" });
  });

  app.post<{ Params: AccountParams }>("/accounts/:accountId/leave", async (request, reply) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    await manager.leave(accountId, parseLeaveRequest(request.body));
    await reply.send({ status: "ok" });
  });

  app.post<{ Params: AccountParams }>("/accounts/:accountId/read", async (request, reply) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    await manager.read(accountId, parseReadRequest(request.body));
    await reply.send({ status: "ok" });
  });

  app.post<{ Params: AccountParams }>("/accounts/:accountId/typing", async (request, reply) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    await manager.typing(accountId, parseTypingRequest(request.body));
    await reply.send({ status: "ok" });
  });

  app.post<{ Params: AccountParams }>("/accounts/:accountId/react", async (request, reply) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    await manager.react(accountId, parseReactRequest(request.body));
    await reply.send({ status: "ok" });
  });

  app.post<{ Params: AccountParams }>("/accounts/:accountId/vote", async (request, reply) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    await manager.vote(accountId, parseVoteRequest(request.body));
    await reply.send({ status: "ok" });
  });

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/poll/close",
    async (request, reply) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      await manager.closePoll(accountId, parsePollCloseRequest(request.body));
      await reply.send({ status: "ok" });
    },
  );

  app.get<{ Params: AccountParams }>(
    "/accounts/:accountId/directory/search",
    async (request) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const query = parseDirectorySearchQuery(request.query);
      return manager.directorySearch(accountId, query);
    },
  );

  app.post<{ Params: AccountParams }>(
    "/accounts/:accountId/chats/direct",
    async (request) => {
      const accountId = requireUuid(request.params.accountId, "accountId");
      const body = parseDirectChatRequest(request.body);
      return manager.directChat(accountId, body);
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
          mode: body.mode,
          seconds: body.seconds ?? null,
          applied: result.applied,
          reason: result.reason ?? null,
        },
        "chat mute",
      );
      await reply.send({ status: "ok", ...result });
    },
  );

  app.post<{ Params: AccountParams }>("/accounts/:accountId/logout", async (request, reply) => {
    const accountId = requireUuid(request.params.accountId, "accountId");
    await manager.logout(accountId);
    await reply.send({ status: "ok" });
  });

  return app;
}

/** Exposed for tests that need to validate account ids consistently. */
export { BadRequestError };
