#!/usr/bin/env node
/**
 * End-to-end smoke test for the ppipac server + WhatsApp bridge.
 *
 * Runs against a throwaway data directory with the bridge in MOCK_WHATSAPP=1
 * mode, so no phone or real WhatsApp account is needed. Start the stack with
 * `scripts/e2e.sh` (which wires the environment and ports for you).
 *
 * Covered: register, session, WhatsApp start, bridge event ingestion, chat and
 * message storage, read state, outgoing send through the bridge, mock echo,
 * media upload, view-once receive, 410 on the second view, owner reveal.
 */

import { createHmac, randomBytes } from "node:crypto";

const BASE = (process.env.PPIPAC_E2E_BASE ?? "http://127.0.0.1:18081").replace(/\/+$/, "");
const API = `${BASE}/api/v1`;
const INTERNAL = `${BASE}/internal`;
const BRIDGE_TOKEN = process.env.BRIDGE_TOKEN ?? "ppipac-e2e-token";

function assert(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`ok - ${message}`);
}

async function jsonFetch(url, { method = "GET", token, body, raw = false } = {}) {
  const response = await fetch(url, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body && !(body instanceof FormData) ? { "content-type": "application/json" } : {}),
    },
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  });
  if (raw) return response;
  const text = await response.text();
  let parsed;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: response.status, body: parsed };
}

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAABAAAAAQBPJcTWAAAAF0lEQVR4nGP4y8BAEiJN9aiGUQ1DSgMAfsz9ATa/hGgAAAAASUVORK5CYII=",
  "base64",
);

async function main() {
  const username = `e2e${Date.now().toString(36)}`;
  const dek = randomBytes(32);
  const vault = {
    version: 1,
    mode: "encrypted",
    kdf: {
      algo: "argon2id",
      salt_b64: randomBytes(16).toString("base64"),
      m_cost: 65536,
      t_cost: 3,
      p_cost: 1,
    },
    wrapped_dek_b64: randomBytes(72).toString("base64"),
    verifier_b64: createHmac("sha256", dek)
      .update(`ppipac:v1:verifier:${username}`)
      .digest("base64"),
  };
  const register = await jsonFetch(`${API}/auth/register`, {
    method: "POST",
    body: {
      username,
      password: "correct horse battery",
      storage_mode: "encrypted",
      vault,
    },
  });
  assert(register.status === 201, `register returns 201 (${register.status})`);
  const token = register.body.token;
  const user = register.body.user;
  assert(typeof token === "string" && token.startsWith("pp_"), "register returns a session token");
  assert(user.storage_mode === "encrypted", "account is encrypted");

  let session = await jsonFetch(`${API}/auth/session`, { token });
  assert(session.status === 200 && session.body.user.username === username, "session restores");
  assert(session.body.locked === true, "encrypted account starts locked");

  const unlock = await jsonFetch(`${API}/auth/unlock`, {
    method: "POST",
    token,
    body: { dek_b64: dek.toString("base64") },
  });
  assert(unlock.status === 200, `vault unlocks (${unlock.status})`);
  session = await jsonFetch(`${API}/auth/session`, { token });
  assert(session.body.locked === false, "encrypted account is unlocked");

  const start = await jsonFetch(`${API}/whatsapp/session`, { method: "POST", token, body: {} });
  assert([200, 202].includes(start.status), `WhatsApp start accepted (${start.status})`);
  let status;
  for (let i = 0; i < 20; i++) {
    status = await jsonFetch(`${API}/whatsapp/status`, { token });
    if (status.body?.state === "connected") break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert(status.body?.state === "connected", "mock WhatsApp reaches connected");

  const remote = "15551234567@s.whatsapp.net";
  const chatRemote = "e2e-chat@s.whatsapp.net";
  const incoming = await fetch(`${INTERNAL}/bridge/events`, {
    method: "POST",
    headers: { authorization: `Bearer ${BRIDGE_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({
      type: "message",
      user_id: user.id,
      event_id: `evt-${Date.now()}`,
      timestamp: new Date().toISOString(),
      data: {
        chat: { remote_id: chatRemote, title: "E2E Chat", kind: "direct" },
        message: {
          remote_id: "incoming-1",
          sender_remote_id: remote,
          sender_name: "Echo",
          timestamp: new Date().toISOString(),
          direction: "incoming",
          kind: "text",
          text: "hello from e2e",
          view_once: false,
          status: "delivered",
        },
      },
    }),
  });
  assert(incoming.status === 200, `bridge event accepted (${incoming.status})`);

  const chats = await jsonFetch(`${API}/chats`, { token });
  assert(chats.status === 200 && chats.body.chats.length === 1, "chat list has one chat");
  const chat = chats.body.chats[0];
  assert(chat.title === "E2E Chat", "chat title is stored");
  assert(chat.last_message_preview === "hello from e2e", "chat preview is decrypted");

  const messages = await jsonFetch(`${API}/chats/${chat.id}/messages`, { token });
  assert(messages.status === 200 && messages.body.messages.length === 1, "one message stored");
  assert(messages.body.messages[0].text === "hello from e2e", "message text is returned");

  const bootstrap = await jsonFetch(`${API}/bootstrap`, { token });
  assert(bootstrap.status === 200, `bootstrap returns 200 (${bootstrap.status})`);
  assert(bootstrap.body.chats.length === 1, "bootstrap returns the chat list");
  assert(bootstrap.body.chats[0].last_message?.text === "hello from e2e", "bootstrap includes the last message");
  assert(typeof bootstrap.body.cursor === "string" && bootstrap.body.cursor.length > 0, "bootstrap returns a sync cursor");
  const bootstrapCursor = bootstrap.body.cursor;

  const read = await jsonFetch(`${API}/chats/${chat.id}/read`, { method: "POST", token, body: {} });
  assert(read.status === 200 && read.body.unread_count === 0, "mark read clears unread");

  const send = await jsonFetch(`${API}/chats/${chat.id}/messages`, {
    method: "POST",
    token,
    body: { text: "reply from e2e" },
  });
  assert(send.status === 201, `send returns 201 (${send.status})`);
  assert(send.body.direction === "outgoing", "sent message is outgoing");
  assert(
    ["sent", "pending"].includes(send.body.status),
    `outgoing message was accepted by the bridge (status: ${send.body.status})`,
  );

  let after = null;
  let echo = null;
  for (let i = 0; i < 12; i++) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    after = await jsonFetch(`${API}/chats/${chat.id}/messages`, { token });
    echo = after.body.messages.find(
      (message) => message.direction === "incoming" && message.text === "reply from e2e",
    );
    if (echo) break;
  }
  if (!echo) console.error(JSON.stringify(after?.body?.messages ?? after, null, 2));
  assert(Boolean(echo), "mock bridge echoed the outgoing message");

  await new Promise((resolve) => setTimeout(resolve, 20));
  const sync = await jsonFetch(`${API}/sync?since=${encodeURIComponent(bootstrapCursor)}`, { token });
  assert(sync.status === 200, `delta sync returns 200 (${sync.status})`);
  assert(
    sync.body.messages.some((message) => message.text === "reply from e2e"),
    "delta sync includes messages created after the cursor",
  );

  // View-once receive path.
  const form = new FormData();
  form.append("file", new Blob([PNG], { type: "image/png" }), "once.png");
  form.append("kind", "image");
  form.append("view_once", "true");
  const upload = await jsonFetch(`${API}/media`, { method: "POST", token, body: form });
  assert(upload.status === 201, `media upload returns 201 (${upload.status})`);
  const media = upload.body.media;
  assert(media.kind === "image" && media.mime_type === "image/png", "media metadata is stored");
  assert(media.thumbnail_available === true, "image media reports a generated thumbnail");

  const thumbnail = await jsonFetch(`${API}/media/${media.id}/thumbnail`, { token, raw: true });
  assert(thumbnail.status === 200, `thumbnail returns 200 (${thumbnail.status})`);
  assert((thumbnail.headers.get("content-type") ?? "").startsWith("image/"), "thumbnail has an image content type");
  assert((await thumbnail.arrayBuffer()).byteLength > 0, "thumbnail has bytes");

  const onceEvent = await fetch(`${INTERNAL}/bridge/events`, {
    method: "POST",
    headers: { authorization: `Bearer ${BRIDGE_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({
      type: "message",
      user_id: user.id,
      event_id: `evt-once-${Date.now()}`,
      timestamp: new Date().toISOString(),
      data: {
        chat: { remote_id: chatRemote, title: "E2E Chat", kind: "direct" },
        message: {
          remote_id: "incoming-once-1",
          sender_remote_id: remote,
          sender_name: "Echo",
          timestamp: new Date().toISOString(),
          direction: "incoming",
          kind: "image",
          text: null,
          media,
          view_once: true,
          status: "delivered",
        },
      },
    }),
  });
  assert(onceEvent.status === 200, "view-once bridge event accepted");

  const onceMessages = await jsonFetch(`${API}/chats/${chat.id}/messages`, { token });
  const onceMessage = onceMessages.body.messages.find(
    (message) => message.view_once && message.media?.id === media.id,
  );
  assert(Boolean(onceMessage), "view-once message is stored with media");
  assert(onceMessage.viewed_at === null, "view-once is unopened");

  // Before the tap neither the thumbnail nor the full file may be fetched.
  const hiddenThumb = await jsonFetch(`${API}/media/${media.id}/thumbnail`, { token, raw: true });
  assert(
    hiddenThumb.status === 403,
    `unopened view-once thumbnail is forbidden (${hiddenThumb.status})`,
  );
  const hiddenFull = await jsonFetch(`${API}/media/${media.id}`, { token, raw: true });
  assert(
    hiddenFull.status === 403,
    `unopened view-once full download is forbidden (${hiddenFull.status})`,
  );

  const first = await jsonFetch(`${API}/media/${media.id}?open=1`, { token, raw: true });
  assert(first.status === 200, `first view-once download succeeds (${first.status})`);
  const firstBytes = Buffer.from(await first.arrayBuffer());
  assert(firstBytes.equals(PNG), "view-once bytes round-trip");

  const second = await jsonFetch(`${API}/media/${media.id}`, { token, raw: true });
  assert(second.status === 410, `second view-once download is 410 (${second.status})`);

  const reveal = await jsonFetch(`${API}/messages/${onceMessage.id}/reveal`, {
    method: "POST",
    token,
    body: {},
  });
  assert(reveal.status === 200, `reveal returns 200 (${reveal.status})`);
  assert(reveal.body.media?.id === media.id, "revealed message carries media metadata");

  const revealed = await jsonFetch(`${API}/media/${media.id}?reveal=1`, { token, raw: true });
  assert(revealed.status === 200, `revealed media download succeeds (${revealed.status})`);

  console.log("\nE2E PASS");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
