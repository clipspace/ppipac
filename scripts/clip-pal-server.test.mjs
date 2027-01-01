// Tests for the authenticated internal-server client used by clip pal.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  AGENT_TOKEN_HEADER,
  buildAgentRequest,
  fetchContext,
  fetchGenZ,
  fetchIncoming,
  fetchMediaBytes,
  fetchUsers,
} from "./lib/clip-pal-server.mjs";

function response(status, body) {
  return {
    status,
    ok: status >= 200 && status < 300,
    statusText: status === 200 ? "OK" : "ERR",
    json: async () => body,
    arrayBuffer: async () => Buffer.from(body ?? []),
  };
}

test("buildAgentRequest sends the agent token and JSON body", () => {
  const { url, init } = buildAgentRequest({
    baseUrl: "http://127.0.0.1:18090/",
    token: "secret",
    method: "POST",
    path: "/internal/agent/notify",
    body: { text: "hi" },
  });
  assert.equal(url, "http://127.0.0.1:18090/internal/agent/notify");
  assert.equal(init.method, "POST");
  assert.equal(init.headers[AGENT_TOKEN_HEADER], "secret");
  assert.equal(init.headers["content-type"], "application/json");
  assert.equal(init.body, JSON.stringify({ text: "hi" }));
  assert.throws(
    () => buildAgentRequest({ baseUrl: "http://x", token: "", path: "/p" }),
    /AGENT_TOKEN/,
  );
});

test("fetchIncoming/fetchContext decode messages and send row limits", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith("/clip-pal/messages")) {
      return response(200, { messages: [{ rowid: 2, text: "ahoj" }] });
    }
    return response(200, { messages: [{ id: "m1", text: "" }] });
  };
  const incoming = await fetchIncoming({
    baseUrl: "http://127.0.0.1:18090",
    token: "t",
    sinceRowid: 7,
    limit: 3,
    fetchImpl,
  });
  assert.deepEqual(incoming, [{ rowid: 2, text: "ahoj" }]);
  const context = await fetchContext({
    baseUrl: "http://127.0.0.1:18090",
    token: "t",
    chatId: "c1",
    limit: 40,
    fetchImpl,
  });
  assert.deepEqual(context, [{ id: "m1", text: "" }]);
  assert.equal(calls[0].init.headers[AGENT_TOKEN_HEADER], "t");
  assert.equal(JSON.parse(calls[0].init.body).since_rowid, 7);
  assert.equal(JSON.parse(calls[1].init.body).chat_id, "c1");
});

test("fetchMediaBytes rejects invalid ids without a request and handles missing", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return response(404, {});
  };
  assert.equal(
    await fetchMediaBytes({
      baseUrl: "http://x",
      token: "t",
      mediaId: "../escape",
      fetchImpl,
    }),
    null,
  );
  assert.equal(calls, 0);
  assert.equal(
    await fetchMediaBytes({
      baseUrl: "http://x",
      token: "t",
      mediaId: "abc-123",
      fetchImpl,
    }),
    null,
  );
  const bytes = await fetchMediaBytes({
    baseUrl: "http://x",
    token: "t",
    mediaId: "abc-123",
    fetchImpl: async (url, init) => {
      assert.equal(url, "http://x/internal/agent/clip-pal/media/abc-123");
      assert.equal(init.headers[AGENT_TOKEN_HEADER], "t");
      return response(200, Buffer.from([1, 2, 3]));
    },
  });
  assert.deepEqual(bytes, Buffer.from([1, 2, 3]));
});

test("fetchUsers/fetchGenZ decode server responses and surface errors", async () => {
  const users = await fetchUsers({
    baseUrl: "http://x",
    token: "t",
    fetchImpl: async () => response(200, { users: [{ id: "u", username: "a" }] }),
  });
  assert.deepEqual(users, [{ id: "u", username: "a" }]);
  const enabled = await fetchGenZ({
    baseUrl: "http://x",
    token: "t",
    username: "a",
    fetchImpl: async (_url, init) => {
      assert.deepEqual(JSON.parse(init.body), { username: "a" });
      return response(200, { enabled: true });
    },
  });
  assert.equal(enabled, true);
  await assert.rejects(
    fetchGenZ({
      baseUrl: "http://x",
      token: "t",
      username: "a",
      fetchImpl: async () =>
        response(401, { error: { code: "unauthorized", message: "invalid agent token" } }),
    }),
    /invalid agent token/,
  );
});
