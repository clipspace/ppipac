// Tests for the clip pal typing-indicator request contract.
// Pure helpers only: no network, no server.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildTypingPayload,
  buildTypingRequest,
  TYPING_PATH,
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