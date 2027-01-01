import { afterEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";

import { buildServer } from "../src/server.js";
import { SessionManager } from "../src/sessions/manager.js";
import type { LoggerLike } from "../src/events.js";
import type {
  BridgeEventDataMap,
  EventEnvelope,
  PairingCodeEventData,
  WhatsAppStatus,
} from "../src/types.js";
import type {
  AdapterCallbacks,
  SessionContext,
} from "../src/whatsapp/adapter.js";
import { MockWhatsAppAdapter } from "../src/whatsapp/mock.js";
import {
  PAIRING_CODE_TTL_MS,
  effectivePairingState,
  idlePairingState,
  type PairingState,
} from "../src/whatsapp/pairing.js";
import {
  startEventCollector,
  testConfig,
  waitFor,
  type EventCollector,
} from "./helpers.js";

const TOKEN = "test-bridge-token";
const USER_A = "2f1c0000-0000-4000-8000-0000000000a1";
const USER_B = "2f1c0000-0000-4000-8000-0000000000b2";
const USER_C = "2f1c0000-0000-4000-8000-0000000000c3";
const EVENT_BASE = "http://127.0.0.1:8080";

const managers: SessionManager[] = [];
const collectors: EventCollector[] = [];
const apps: FastifyInstance[] = [];

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(managers.splice(0).map((manager) => manager.shutdown()));
  await Promise.all(collectors.splice(0).map((collector) => collector.close()));
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

function silentLogger(): LoggerLike {
  const logger: LoggerLike = {
    level: "silent",
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    child: () => logger,
  };
  return logger;
}

async function setupManager(): Promise<{
  manager: SessionManager;
  collector: EventCollector;
}> {
  const collector = await startEventCollector();
  collectors.push(collector);
  const manager = new SessionManager({
    config: testConfig({ mockWhatsapp: true }),
    logger: silentLogger(),
  });
  managers.push(manager);
  return { manager, collector };
}

async function setupServer(): Promise<{
  app: FastifyInstance;
  collector: EventCollector;
}> {
  const collector = await startEventCollector();
  collectors.push(collector);
  const app = buildServer(testConfig({ mockWhatsapp: true }));
  apps.push(app);
  return { app, collector };
}

function isType<T extends keyof BridgeEventDataMap>(
  event: EventEnvelope,
  type: T,
): event is EventEnvelope<T> {
  return event.type === type;
}

function pairingCodes(
  collector: EventCollector,
  userId: string,
): PairingCodeEventData[] {
  return collector.events
    .filter(
      (event) =>
        event.user_id === userId &&
        isType(event, "pairing_code"),
    )
    .map((event) => event.data);
}

function startPhone(
  manager: SessionManager,
  collector: EventCollector,
  userId: string,
  phone: string,
  replace = false,
): Promise<WhatsAppStatus> {
  return manager.start(userId, {
    event_url: collector.url,
    internal_base_url: EVENT_BASE,
    phone_number: phone,
    ...(replace ? { replace: true } : {}),
  });
}

describe("pairing lifecycle", () => {
  it("keeps the socket/code stable across idempotent refresh requests and replays the code", async () => {
    const { manager, collector } = await setupManager();
    const status = await startPhone(manager, collector, USER_A, "+420 777 000 000");
    expect(status.state).toBe("pairing");

    const first = manager.getPairingState(USER_A);
    expect(first).toMatchObject({
      phase: "code_ready",
      code: "MOCK2345",
      phone_number: "+420777000000",
      can_refresh: true,
      last_error: null,
      last_error_code: null,
    });
    expect(first.issued_at).not.toBeNull();
    expect(Date.parse(first.expires_at ?? "")).toBeGreaterThan(Date.now());
    await waitFor(() => pairingCodes(collector, USER_A).length === 1);

    // A late subscriber recovers the live code and expiry on subscribe.
    const seen: PairingState[] = [];
    const unsubscribe = manager.subscribePairing(USER_A, (state) =>
      seen.push(state),
    );
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      phase: "code_ready",
      code: "MOCK2345",
      expires_at: first.expires_at,
    });

    // A UI refresh calls start again (even with replace:true as the old web
    // client did): the valid code, expiry and socket must stay unchanged and
    // the current code event is replayed to the event sink.
    const again = await startPhone(
      manager,
      collector,
      USER_A,
      "+420 777 000 000",
      true,
    );
    expect(again.state).toBe("pairing");
    const second = manager.getPairingState(USER_A);
    expect(second.phase).toBe("code_ready");
    expect(second.code).toBe("MOCK2345");
    expect(second.issued_at).toBe(first.issued_at);
    expect(second.expires_at).toBe(first.expires_at);
    await waitFor(() => pairingCodes(collector, USER_A).length === 2);
    const replayed = pairingCodes(collector, USER_A)[1];
    expect(replayed).toMatchObject({
      code: "MOCK2345",
      phone_number: "+420777000000",
      expires_at: first.expires_at,
    });

    // Explicit refresh asks the same live session for a new code; no new
    // session/start happens (mock only increments its code on refresh).
    const refreshed = await manager.refreshPairing(USER_A);
    expect(refreshed).toMatchObject({
      phase: "code_ready",
      code: "MOCK2346",
      phone_number: "+420777000000",
    });
    expect(Date.parse(refreshed.expires_at ?? "")).toBeGreaterThanOrEqual(
      Date.parse(first.expires_at ?? ""),
    );
    expect(seen.at(-1)?.code).toBe("MOCK2346");
    await waitFor(
      () =>
        pairingCodes(collector, USER_A).some((data) => data.code === "MOCK2346"),
    );
    unsubscribe();
  });

  it("replays the current code/QR on demand and serves the snapshot over REST", async () => {
    const { app, collector } = await setupServer();
    const headers = { "x-bridge-token": TOKEN };

    // Unknown user is idle.
    const idle = await app.inject({
      method: "GET",
      url: `/sessions/${USER_A}/pairing`,
      headers,
    });
    expect(idle.statusCode).toBe(200);
    expect(idle.json()).toMatchObject({
      phase: "idle",
      code: null,
      expires_at: null,
      can_refresh: false,
    });

    const start = await app.inject({
      method: "POST",
      url: `/sessions/${USER_A}/start`,
      headers,
      payload: {
        event_url: collector.url,
        internal_base_url: EVENT_BASE,
        phone_number: "420777000000",
      },
    });
    expect(start.statusCode).toBe(200);
    await waitFor(() => pairingCodes(collector, USER_A).length === 1);
    const current = await app.inject({
      method: "GET",
      url: `/sessions/${USER_A}/pairing`,
      headers,
    });
    expect(current.statusCode).toBe(200);
    const pairing = current.json() as PairingState;
    expect(pairing.phase).toBe("code_ready");
    expect(pairing.code).toBe("MOCK2345");

    const replay = await app.inject({
      method: "POST",
      url: `/sessions/${USER_A}/pairing/replay`,
      headers,
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toMatchObject({
      phase: "code_ready",
      code: "MOCK2345",
      expires_at: pairing.expires_at,
    });
    await waitFor(() => pairingCodes(collector, USER_A).length === 2);
    expect(pairingCodes(collector, USER_A)[1]?.expires_at).toBe(pairing.expires_at);

    const refresh = await app.inject({
      method: "POST",
      url: `/sessions/${USER_A}/pairing/refresh`,
      headers,
      payload: {},
    });
    expect(refresh.statusCode).toBe(200);
    expect(refresh.json()).toMatchObject({
      phase: "code_ready",
      code: "MOCK2346",
      phone_number: "+420777000000",
    });
    await waitFor(() =>
      pairingCodes(collector, USER_A).some((data) => data.code === "MOCK2346"),
    );

    const abandon = await app.inject({
      method: "POST",
      url: `/sessions/${USER_A}/pairing/abandon`,
      headers,
    });
    expect(abandon.statusCode).toBe(200);
    expect(abandon.json()).toMatchObject({
      phase: "idle",
      code: null,
      expires_at: null,
    });
    const after = await app.inject({
      method: "GET",
      url: `/sessions/${USER_A}/pairing`,
      headers,
    });
    expect(after.json()).toMatchObject({ phase: "idle", code: null });

    // REST routes stay behind the bridge token.
    const unauthorized = await app.inject({
      method: "GET",
      url: `/sessions/${USER_A}/pairing`,
    });
    expect(unauthorized.statusCode).toBe(401);
  });

  it("replays the current QR without restarting the session", async () => {
    const { manager, collector } = await setupManager();
    await manager.start(USER_A, {
      event_url: collector.url,
      internal_base_url: EVENT_BASE,
    });
    await waitFor(
      () => collector.events.filter((event) => event.user_id === USER_A && isType(event, "qr")).length === 1,
    );
    const state = manager.getPairingState(USER_A);
    expect(state.phase).toBe("qr_ready");
    expect(state.code).toBeNull();
    expect(state.expires_at).not.toBeNull();
    const replay = manager.replayPairing(USER_A);
    expect(replay).toMatchObject({
      phase: "qr_ready",
      expires_at: state.expires_at,
    });
    await waitFor(
      () => collector.events.filter((event) => event.user_id === USER_A && isType(event, "qr")).length === 2,
    );
    const qrs = collector.events.filter(
      (event) => event.user_id === USER_A && isType(event, "qr"),
    );
    expect(qrs[0]?.data.qr).toBe(qrs[1]?.data.qr);
    await manager.stop(USER_A);
  });

  it("isolates pairing state, refresh and stop per user", async () => {
    const { manager, collector } = await setupManager();
    await startPhone(manager, collector, USER_A, "+420 777 000 001");
    await startPhone(manager, collector, USER_B, "+420 111 222 333");
    await waitFor(
      () =>
        pairingCodes(collector, USER_A).length === 1 &&
        pairingCodes(collector, USER_B).length === 1,
    );
    const a1 = manager.getPairingState(USER_A);
    const b1 = manager.getPairingState(USER_B);
    expect(a1.phone_number).toBe("+420777000001");
    expect(b1.phone_number).toBe("+420111222333");
    expect(a1.code).toBe("MOCK2345");
    expect(b1.code).toBe("MOCK2345");

    const seenA: PairingState[] = [];
    const seenB: PairingState[] = [];
    const unsubA = manager.subscribePairing(USER_A, (state) => seenA.push(state));
    const unsubB = manager.subscribePairing(USER_B, (state) => seenB.push(state));
    seenA.length = 0;
    seenB.length = 0;

    const refreshedA = await manager.refreshPairing(USER_A);
    expect(refreshedA.code).toBe("MOCK2346");
    expect(manager.getPairingState(USER_B)).toMatchObject({
      phase: "code_ready",
      code: "MOCK2345",
      expires_at: b1.expires_at,
    });
    expect(seenA.at(-1)?.code).toBe("MOCK2346");
    expect(seenB.every((state) => state.code !== "MOCK2346")).toBe(true);
    await waitFor(() =>
      pairingCodes(collector, USER_A).some((data) => data.code === "MOCK2346"),
    );
    expect(
      pairingCodes(collector, USER_B).some((data) => data.code === "MOCK2346"),
    ).toBe(false);

    await manager.stop(USER_A);
    expect(manager.getPairingState(USER_A)).toMatchObject({
      phase: "idle",
      code: null,
    });
    expect(manager.getPairingState(USER_B)).toMatchObject({
      phase: "code_ready",
      code: "MOCK2345",
    });
    await manager.abandonPairing(USER_B);
    expect(manager.getPairingState(USER_B)).toMatchObject({
      phase: "idle",
      code: null,
    });
    unsubA();
    unsubB();
  });

  it("expires the code cleanly, supports refresh on the live session, and clears on stop", async () => {
    vi.useFakeTimers();
    const states: PairingState[] = [];
    const statuses: WhatsAppStatus[] = [];
    const codes: PairingCodeEventData[] = [];
    const context: SessionContext = {
      userId: USER_A,
      internalBaseUrl: EVENT_BASE,
      config: testConfig(),
      logger: silentLogger(),
      server: {} as SessionContext["server"],
      callbacks: {
        onQr: () => {},
        onPairingCode: (code) => codes.push(code),
        onPairingState: (state) => states.push(state),
        onStatus: (status) => statuses.push(status),
        onEvent: () => {},
        onDisconnect: () => {},
      } satisfies AdapterCallbacks,
    };
    const session = new MockWhatsAppAdapter().createSession(context);
    await session.start({ phoneNumber: "+420 777 000 000" });
    expect(session.pairingState()).toMatchObject({
      phase: "code_ready",
      code: "MOCK2345",
    });
    expect(codes).toHaveLength(1);
    expect(states.at(-1)?.phase).toBe("code_ready");

    vi.advanceTimersByTime(PAIRING_CODE_TTL_MS + 1);
    expect(session.pairingState()).toMatchObject({
      phase: "expired",
      code: null,
      last_error_code: "pairing_expired",
    });
    expect(session.status()).toMatchObject({
      state: "pairing",
      last_error_code: "pairing_expired",
    });
    expect(states.at(-1)?.phase).toBe("expired");

    // Explicit refresh on the still-running session issues a new code.
    const refreshed = await session.refreshPairing();
    expect(refreshed).toMatchObject({
      phase: "code_ready",
      code: "MOCK2346",
    });
    expect(refreshed.expires_at).not.toBeNull();
    expect(session.status().last_error_code).toBeNull();
    expect(codes).toHaveLength(2);
    expect(codes[1]?.code).toBe("MOCK2346");

    vi.advanceTimersByTime(PAIRING_CODE_TTL_MS + 1);
    expect(session.pairingState().phase).toBe("expired");

    await session.stop();
    expect(session.pairingState()).toMatchObject({
      phase: "idle",
      code: null,
      phone_number: null,
      expires_at: null,
      can_refresh: false,
    });
    expect(session.status().state).toBe("disconnected");
  });

  it("treats a read-time passed expiry as expired without exposing the dead code", () => {
    const live = {
      ...idlePairingState(),
      phase: "code_ready" as const,
      code: "ABCDEFGH",
      phone_number: "+420777000000",
      issued_at: "2026-01-01T00:00:00.000Z",
      expires_at: "2026-01-01T00:01:00.000Z",
      can_refresh: true,
    };
    expect(
      effectivePairingState(live, Date.parse("2026-01-01T00:00:30.000Z")),
    ).toMatchObject({ phase: "code_ready", code: "ABCDEFGH" });
    expect(
      effectivePairingState(live, Date.parse("2026-01-01T00:01:01.000Z")),
    ).toMatchObject({
      phase: "expired",
      code: null,
      last_error_code: "pairing_expired",
    });
  });

  it("leaves a connected account untouched on abandon", async () => {
    const { manager, collector } = await setupManager();
    await manager.start(USER_C, {
      event_url: collector.url,
      internal_base_url: EVENT_BASE,
    });
    await waitFor(() => manager.status(USER_C).state === "connected");
    const before = manager.getPairingState(USER_C);
    expect(before.phase).toBe("idle");
    const abandoned = await manager.abandonPairing(USER_C);
    expect(abandoned.phase).toBe("idle");
    expect(manager.status(USER_C).state).toBe("connected");
    await manager.stop(USER_C);
    expect(manager.getPairingState(USER_C).phase).toBe("idle");
  });
});
