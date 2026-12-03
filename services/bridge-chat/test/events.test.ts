import { describe, expect, it } from "vitest";

import { validateEventEnvelope } from "../src/events.js";
import type { EventEnvelope } from "../src/types.js";

const USER_ID = "2f1c0000-0000-4000-8000-000000000001";
const ACCOUNT_ID = "2f1c0000-0000-4000-8000-000000000101";
const EVENT_ID = "2f1c0000-0000-4000-8000-000000000201";

function messageEnvelope(overrides: Partial<Record<string, unknown>> = {}): EventEnvelope {
  const message = {
    remote_id: "m1",
    sender_remote_id: "u1",
    sender_name: "Alice",
    timestamp: "2026-01-01T00:00:00.000Z",
    direction: "incoming",
    kind: "text",
    text: "hello",
    media: null,
    reply_to_remote_id: null,
    thread_id: null,
    mentions: [],
    poll: null,
    status: null,
    historical: false,
    voice_duration_ms: null,
    waveform: null,
    view_once: false,
    ephemeral: false,
    expires_at: null,
    ...overrides,
  };
  return {
    type: "message",
    user_id: USER_ID,
    account_id: ACCOUNT_ID,
    source: "telegram",
    event_id: EVENT_ID,
    timestamp: "2026-01-01T00:00:00.000Z",
    data: {
      chat: { remote_id: "c1", title: "Alice", kind: "direct" },
      message,
    },
  } as EventEnvelope;
}

describe("event envelope validation", () => {
  it("accepts a well-formed message", () => {
    expect(validateEventEnvelope(messageEnvelope())).toBeNull();
  });

  it("rejects invalid account, user, event ids, and source", () => {
    expect(
      validateEventEnvelope({ ...messageEnvelope(), user_id: "not-a-uuid" } as EventEnvelope),
    ).toMatch(/user_id/);
    expect(
      validateEventEnvelope({ ...messageEnvelope(), account_id: "nope" } as EventEnvelope),
    ).toMatch(/account_id/);
    expect(
      validateEventEnvelope({ ...messageEnvelope(), event_id: "nope" } as EventEnvelope),
    ).toMatch(/event_id/);
    expect(
      validateEventEnvelope({ ...messageEnvelope(), source: "irc" } as unknown as EventEnvelope),
    ).toMatch(/source/);
  });

  it("rejects future timestamps and oversized text", () => {
    const future = new Date(Date.now() + 60 * 60_000).toISOString();
    expect(validateEventEnvelope({ ...messageEnvelope(), timestamp: future } as EventEnvelope)).toMatch(
      /future/,
    );
    expect(
      validateEventEnvelope(messageEnvelope({ text: "x".repeat(65_537) })),
    ).toMatch(/message.text/);
  });

  it("rejects malformed media refs and mentions", () => {
    expect(
      validateEventEnvelope(
        messageEnvelope({
          media: { id: "m", kind: "executable", mime_type: "x", file_name: null, size_bytes: 1 },
        }),
      ),
    ).toMatch(/media.kind/);
    expect(
      validateEventEnvelope(messageEnvelope({ media: { id: "", kind: "image" } })),
    ).toMatch(/media.id/);
    expect(
      validateEventEnvelope(
        messageEnvelope({
          mentions: Array.from({ length: 101 }, (_, index) => ({ id: `u${index}` })),
        }),
      ),
    ).toMatch(/mentions/);
  });

  it("rejects malformed polls", () => {
    expect(
      validateEventEnvelope(
        messageEnvelope({
          kind: "poll",
          poll: {
            id: "p",
            question: "Q",
            options: [{ id: "a", text: "A" }],
            multiple: false,
            anonymous: true,
            expires_at: null,
            closed: false,
            native: true,
            votes: [],
            totals: [],
          },
        }),
      ),
    ).toMatch(/2-10/);
  });

  it("rejects oversized envelopes with the configured byte cap", () => {
    expect(validateEventEnvelope(messageEnvelope(), 64)).toMatch(/too large/);
  });
});
