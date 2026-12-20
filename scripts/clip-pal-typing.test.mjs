// Tests for the clip pal typing-indicator request contract.
// Pure helpers only: no network, no server.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildTypingPayload,
  buildTypingRequest,
  postTypingIndicator,
  TYPING_PATH,
  withTypingIndicator,
} from "./lib/clip-pal-typing.mjs";

test("buildTypingPayload: target is optional and is_typing is boolean", () => {
  assert.deepEqual(buildTypingPayload("jachymsolta", true), {
    user: "jachymsolta",
    is_typing: true,
  });
  assert.deepEqual(buildTypingPayload(null, false), { is_typing: false });
  assert.deepEqual(buildTypingPayload("", 0), { is_typing: false });
  assert.equal(TYPING_PATH, "/internal/agent/typing");
});

test("buildTypingRequest: matches agent-notify auth header and body shape", () => {
  const { url, init } = buildTypingRequest({
    baseUrl: "http://127.0.0.1:18090/",
    token: "test-token",
    target: "jachymsolta",
    isTyping: true,
  });
  assert.equal(url, "http://127.0.0.1:18090/internal/agent/typing");
  assert.equal(init.method, "POST");
  assert.equal(init.headers["content-type"], "application/json");
  assert.equal(init.headers["x-agent-token"], "test-token");
  assert.deepEqual(JSON.parse(init.body), {
    user: "jachymsolta",
    is_typing: true,
  });
});

test("withTypingIndicator: awaits typing on before work and off in finally", async () => {
  const events = [];
  const post = async (isTyping) => {
    events.push(`post:${isTyping}:start`);
    await new Promise((resolve) => setTimeout(resolve, 5));
    events.push(`post:${isTyping}:done`);
  };
  const value = await withTypingIndicator(post, async () => {
    events.push("work");
    return "ok";
  });
  assert.equal(value, "ok");
  assert.deepEqual(events, [
    "post:true:start",
    "post:true:done",
    "work",
    "post:false:start",
    "post:false:done",
  ]);

  const errorFlags = [];
  await assert.rejects(
    withTypingIndicator(
      async (isTyping) => {
        errorFlags.push(isTyping);
      },
      async () => {
        throw new Error("boom");
      },
    ),
    /boom/,
  );
  assert.deepEqual(errorFlags, [true, false]);
});

test("postTypingIndicator: sends payload with a timeout signal and swallows failures", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({
      url,
      body: JSON.parse(init.body),
      hasSignal: Boolean(init.signal),
    });
    return { arrayBuffer: async () => new ArrayBuffer(0) };
  };
  const ok = await postTypingIndicator({
    baseUrl: "http://127.0.0.1:18090/",
    token: "test-token",
    target: "jachymsolta",
    isTyping: true,
    fetchImpl,
  });
  assert.equal(ok, true);
  assert.equal(calls[0].url, "http://127.0.0.1:18090/internal/agent/typing");
  assert.deepEqual(calls[0].body, { user: "jachymsolta", is_typing: true });
  assert.equal(calls[0].hasSignal, true);

  const failed = await postTypingIndicator({
    baseUrl: "http://127.0.0.1:18090",
    token: "test-token",
    isTyping: false,
    fetchImpl: async () => {
      throw new Error("network down");
    },
  });
  assert.equal(failed, false);
  const skipped = await postTypingIndicator({
    baseUrl: "http://127.0.0.1:18090",
    token: "",
    isTyping: true,
    fetchImpl,
  });
  assert.equal(skipped, false);
});