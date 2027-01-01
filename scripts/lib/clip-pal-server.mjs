// Authenticated internal-server client for clip pal's reply loop.
//
// clip pal is a normal encrypted account; its messages and media live in an
// encrypted vault. The agent never reads messages.db or media files directly:
// it asks the loopback server's `/internal/agent/*` routes (protected by the
// same AGENT_TOKEN as agent-notify) for decrypted rows and media bytes. The
// server auto-unlocks the assistant vault internally at startup.

import { isValidMediaId, mediaApiPath } from "./clip-pal-media.mjs";

export const AGENT_TOKEN_HEADER = "x-agent-token";

function agentUrl(baseUrl, path) {
  const root = String(baseUrl || "").replace(/\/+$/, "");
  if (!root) throw new Error("server base URL is not configured");
  return `${root}${path}`;
}

export function buildAgentRequest({ baseUrl, token, method = "GET", path, body }) {
  if (!token) throw new Error("AGENT_TOKEN is not configured");
  const headers = { [AGENT_TOKEN_HEADER]: token };
  if (body !== undefined) headers["content-type"] = "application/json";
  return {
    url: agentUrl(baseUrl, path),
    init: {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    },
  };
}

async function readJsonResponse(response, label) {
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) {
    const detail = body?.error
      ? `${body.error.code}: ${body.error.message}`
      : `${response.status} ${response.statusText || ""}`.trim();
    throw new Error(`${label} failed (${detail})`);
  }
  return body ?? {};
}

async function postJson({ baseUrl, token, path, body, timeoutMs = 15_000, fetchImpl = fetch }) {
  const { url, init } = buildAgentRequest({ baseUrl, token, method: "POST", path, body });
  const response = await fetchImpl(url, {
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
  });
  return readJsonResponse(response, path);
}

async function getJson({ baseUrl, token, path, timeoutMs = 15_000, fetchImpl = fetch }) {
  const { url, init } = buildAgentRequest({ baseUrl, token, method: "GET", path });
  const response = await fetchImpl(url, {
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
  });
  return readJsonResponse(response, path);
}

/** Incoming assistant DM rows newer than `sinceRowid`, oldest first. */
export async function fetchIncoming({
  baseUrl,
  token,
  sinceRowid,
  limit,
  timeoutMs,
  fetchImpl,
}) {
  const body = await postJson({
    baseUrl,
    token,
    path: "/internal/agent/clip-pal/messages",
    body: { since_rowid: sinceRowid, limit },
    timeoutMs,
    fetchImpl,
  });
  return Array.isArray(body.messages) ? body.messages : [];
}

/** Recent decrypted context rows for one chat, newest first. */
export async function fetchContext({
  baseUrl,
  token,
  chatId,
  limit,
  timeoutMs,
  fetchImpl,
}) {
  const body = await postJson({
    baseUrl,
    token,
    path: "/internal/agent/clip-pal/context",
    body: { chat_id: chatId, limit },
    timeoutMs,
    fetchImpl,
  });
  return Array.isArray(body.messages) ? body.messages : [];
}

/** Decrypted media bytes for one attachment, or null when it is missing. */
export async function fetchMediaBytes({
  baseUrl,
  token,
  mediaId,
  timeoutMs = 30_000,
  fetchImpl = fetch,
}) {
  const path = mediaApiPath(mediaId);
  if (!path) return null;
  const { url, init } = buildAgentRequest({ baseUrl, token, method: "GET", path });
  const response = await fetchImpl(url, {
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`media fetch failed (${response.status})`);
  }
  return Buffer.from(await response.arrayBuffer());
}

/** Id/username pairs for resolving DM rooms to notify targets. */
export async function fetchUsers({ baseUrl, token, timeoutMs, fetchImpl }) {
  const body = await getJson({
    baseUrl,
    token,
    path: "/internal/agent/users",
    timeoutMs,
    fetchImpl,
  });
  return Array.isArray(body.users) ? body.users : [];
}

/** Whether the recipient enabled Gen Z tone. */
export async function fetchGenZ({
  baseUrl,
  token,
  username,
  timeoutMs,
  fetchImpl,
}) {
  const body = await postJson({
    baseUrl,
    token,
    path: "/internal/agent/gen-z",
    body: { username },
    timeoutMs,
    fetchImpl,
  });
  return body.enabled === true;
}

// Re-exported for tests and callers that validate ids before a request.
export { isValidMediaId, mediaApiPath };
