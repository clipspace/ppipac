import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { callEvent, receiptEvent, reactionEvent } from "../src/whatsapp/extras.js";

/**
 * The bridge and the server are two languages with one wire contract. A drift
 * here is silent: the bridge posts a kind the server's `match` does not know,
 * the server answers 400, and the dispatcher logs "rejected" while the event is
 * gone. These tests read the Rust source so the contract cannot drift again.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");
const serverApi = readFileSync(
  path.join(repoRoot, "apps/server/src/api/mod.rs"),
  "utf8",
);
const bridgeTypes = readFileSync(
  path.join(here, "../src/types.ts"),
  "utf8",
);

/** Kinds declared by `BridgeEventDataMap`; `onEvent` only accepts those. */
function bridgeEventKinds(): string[] {
  const start = bridgeTypes.indexOf("export interface BridgeEventDataMap {");
  expect(start).toBeGreaterThanOrEqual(0);
  const end = bridgeTypes.indexOf("\n}", start);
  const block = bridgeTypes.slice(start, end);
  return [...block.matchAll(/^\s{2}([a-z_]+):/gm)].map((match) => match[1]);
}

/** Server match arms for `envelope.kind.as_str()`. */
function serverEventKinds(): string[] {
  const start = serverApi.indexOf("match envelope.kind.as_str()");
  expect(start).toBeGreaterThanOrEqual(0);
  const end = serverApi.indexOf("other =>", start);
  expect(end).toBeGreaterThan(start);
  const block = serverApi.slice(start, end);
  const kinds = new Set<string>();
  for (const line of block.split("\n")) {
    const arm = /^\s*((?:"[a-z_]+"\s*\|\s*)*"[a-z_]+")\s*=>/.exec(line);
    if (arm === null) continue;
    for (const literal of arm[1].matchAll(/"([a-z_]+)"/g)) {
      kinds.add(literal[1]);
    }
  }
  return [...kinds];
}

/** Fields of a Rust event struct, e.g. `ReceiptEvent`. */
function serverStructFields(name: string): string[] {
  const start = serverApi.indexOf(`struct ${name} {`);
  expect(start, `struct ${name} not found`).toBeGreaterThanOrEqual(0);
  const end = serverApi.indexOf("\n}", start);
  const block = serverApi.slice(start, end);
  return [...block.matchAll(/^\s{4}([a-z_]+):/gm)].map((match) => match[1]);
}

/**
 * Kinds the WhatsApp bridge deliberately emits but the server does not model
 * (stories, channels). The server acknowledges them and logs the kind, so they
 * are dropped visibly rather than retried or 404'd. Every other kind here must
 * have a server arm, and an ignored kind must stay unhandled — if the server
 * starts consuming one, this list has to shrink.
 */
const SERVER_IGNORES = ["status", "newsletter"] as const;

describe("bridge → server event contract", () => {
  it("handles every kind the bridge can emit (or documents the drop)", () => {
    const handled = new Set(serverEventKinds());
    const emitted = bridgeEventKinds();
    const ignored = new Set<string>(SERVER_IGNORES);

    expect(emitted.length).toBeGreaterThan(10);
    const missing = emitted.filter(
      (kind) => !handled.has(kind) && !ignored.has(kind),
    );
    expect(missing, `server has no arm for: ${missing.join(", ")}`).toEqual([]);

    // Tunnel-vision guard: an "ignored" kind must not quietly become handled
    // without the ignore list being updated.
    const nowHandled = SERVER_IGNORES.filter((kind) => handled.has(kind));
    expect(nowHandled, "drop the ignore entry for handled kinds").toEqual([]);
  });

  it("posts to the internal bridge route the server actually mounts", () => {
    expect(serverApi).toContain('.route("/bridge/events"');
    expect(serverApi).toContain('.nest("/internal"');
    // The server hands the bridge this URL in `session start`.
    expect(serverApi).toContain("/internal/bridge/events");
  });

  it("emits receipt fields under the names ReceiptEvent deserializes", () => {
    const declared = new Set(serverStructFields("ReceiptEvent"));
    const data = receiptEvent(
      "15550002222@s.whatsapp.net",
      ["wa-1", "wa-2"],
      "delivered",
      "2026-12-14T09:34:35.000Z",
    );
    expect(Object.keys(data).sort()).toEqual([...declared].sort());
    expect(data.message_remote_ids).toEqual(["wa-1", "wa-2"]);
    // The server's DeliveryStatus accepts exactly these three.
    expect(["sent", "delivered", "read"]).toContain(data.status);
  });

  it("emits reaction fields under the names ReactionEvent deserializes", () => {
    const declared = new Set(serverStructFields("ReactionEvent"));
    const data = reactionEvent("15550002222@s.whatsapp.net", "wa-1", {
      text: "👍",
      key: {
        remoteJid: "15550002222@s.whatsapp.net",
        fromMe: true,
        id: "wa-1",
      },
      senderTimestampMs: 1_766_000_000_000,
    });
    for (const key of Object.keys(data)) {
      expect(declared.has(key), `server ReactionEvent has no ${key}`).toBe(true);
    }
    for (const required of [
      "chat_remote_id",
      "message_remote_id",
      "emoji",
      "sender_remote_id",
      "timestamp",
    ]) {
      expect(data).toHaveProperty(required);
    }
  });

  it("emits call fields under the names CallEvent deserializes", () => {
    const declared = new Set(serverStructFields("CallEvent"));
    const data = callEvent({
      chatId: "15550002222@s.whatsapp.net",
      from: "15550002222@s.whatsapp.net",
      callerPn: "+15550002222",
      isGroup: false,
      id: "CALL-1",
      date: new Date("2026-12-14T09:34:35.000Z"),
      isVideo: true,
      status: "timeout",
      offline: false,
      latencyMs: 12,
    });
    for (const key of Object.keys(data)) {
      expect(declared.has(key), `server CallEvent has no ${key}`).toBe(true);
    }
    for (const required of [
      "chat_remote_id",
      "call_id",
      "sender_remote_id",
      "timestamp",
      "status",
      "is_video",
      "is_group",
      "offline",
    ]) {
      expect(data).toHaveProperty(required);
    }
    expect(data.chat_remote_id).toBe("15550002222@s.whatsapp.net");
    expect(data.call_id).toBe("CALL-1");
    expect(data.status).toBe("timeout");
  });
});
