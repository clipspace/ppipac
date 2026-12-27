/**
 * Everything is discovered from stable source strings in Snapchat's webpack
 * chunks (Cloakchat style) at runtime; no webpack module id is hardcoded.
 * Minified export names are Cloakchat hints with a single-function fallback.
 * The scripts only read the store and call Snapchat's own send / decrypt
 * helpers. They never send read or viewed updates to Snapchat.
 */

const PRELUDE = `
const cacheKey = "__ppipac_snapchat_bridge_cache";
const cache = window[cacheKey] || (window[cacheKey] = {});
const getRequire = () => {
  if (typeof cache.require === "function") return cache.require;
  const chunks = window.webpackChunk_snapchat_web_calling_app;
  if (!Array.isArray(chunks)) return null;
  let req = null;
  try {
    const token = "__ppipac_" + Math.random().toString(36).slice(2);
    chunks.push([[token], {}, function (x) { req = x; }]);
  } catch (error) {
    req = null;
  }
  if (typeof req === "function") cache.require = req;
  return typeof req === "function" ? req : null;
};
const findModuleId = (needles) => {
  const chunks = window.webpackChunk_snapchat_web_calling_app;
  if (!Array.isArray(chunks)) return null;
  for (const chunk of chunks) {
    if (!Array.isArray(chunk)) continue;
    const modules = chunk[1];
    if (!modules || typeof modules !== "object") continue;
    for (const key of Object.keys(modules)) {
      let source = "";
      try {
        const mod = modules[key];
        source = typeof mod === "function" ? Function.prototype.toString.call(mod) : String(mod);
      } catch (error) {
        continue;
      }
      if (needles.every((needle) => source.includes(needle))) return key;
    }
  }
  return null;
};
const getStore = () => {
  if (cache.store) return cache.store;
  const req = getRequire();
  if (req == null) return null;
  if (cache.storeModuleId === undefined) {
    cache.storeModuleId = findModuleId(["broadcastTypingActivity"]);
  }
  if (cache.storeModuleId == null) return null;
  let mod = null;
  try { mod = req(cache.storeModuleId); } catch (error) { return null; }
  if (!mod) return null;
  const values = typeof mod === "object" ? Object.values(mod) : [];
  const store = values.find((value) => value && typeof value.getState === "function" && typeof value.setState === "function");
  if (store) cache.store = store;
  return store || null;
};
const idOf = (value) => {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  if (typeof value === "object") {
    if (typeof value.str === "string") return value.str;
    if (value.value != null) return String(value.value);
    if (value.messageId != null) return idOf(value.messageId);
  }
  return "";
};
const toMillis = (value) => {
  const num = Number(idOf(value));
  if (!Number.isFinite(num) || num <= 0) return Date.now();
  if (num > 1e15) return Math.floor(num / 1000);
  if (num < 1e11) return Math.floor(num * 1000);
  return Math.floor(num);
};
const readVarint = (buf, pos) => {
  let shift = 0;
  let value = 0;
  for (;;) {
    if (pos >= buf.length) return [0, pos];
    const byte = buf[pos++];
    value |= (byte & 0x7f) << shift;
    if (!(byte & 0x80)) return [value >>> 0, pos];
    shift += 7;
    if (shift > 35) return [value >>> 0, pos];
  }
};
const decodeProtoText = (buf) => {
  let pos = 0;
  let text = "";
  let kind = "unknown";
  while (pos < buf.length) {
    const tagInfo = readVarint(buf, pos);
    const tag = tagInfo[0];
    pos = tagInfo[1];
    const field = tag >>> 3;
    const wire = tag & 7;
    if (wire === 2) {
      const lenInfo = readVarint(buf, pos);
      const len = lenInfo[0];
      pos = lenInfo[1];
      const end = Math.min(buf.length, pos + len);
      if (field === 2) {
        kind = "text";
        let cursor = pos;
        while (cursor < end) {
          const innerInfo = readVarint(buf, cursor);
          const innerTag = innerInfo[0];
          cursor = innerInfo[1];
          const innerField = innerTag >>> 3;
          const innerWire = innerTag & 7;
          if (innerWire === 2) {
            const sInfo = readVarint(buf, cursor);
            const sLen = sInfo[0];
            cursor = sInfo[1];
            const sEnd = Math.min(buf.length, cursor + sLen);
            if (innerField === 1) {
              try { text = new TextDecoder("utf-8").decode(buf.slice(cursor, sEnd)); } catch (error) {}
            }
            cursor = sEnd;
          } else if (innerWire === 0) {
            const skip = readVarint(buf, cursor);
            cursor = skip[1];
          } else if (innerWire === 5) {
            cursor += 4;
          } else if (innerWire === 1) {
            cursor += 8;
          } else {
            break;
          }
        }
      } else if (field === 3) {
        kind = "media";
      } else if (field === 4) {
        kind = "snap";
      }
      pos = end;
    } else if (wire === 0) {
      const skip = readVarint(buf, pos);
      pos = skip[1];
    } else if (wire === 5) {
      pos += 4;
    } else if (wire === 1) {
      pos += 8;
    } else {
      break;
    }
  }
  return { text: text.replace(/\\s+$/, ""), kind };
};
const messageText = (message) => {
  const mc = message && message.messageContent ? message.messageContent : {};
  const content = mc.content;
  if (content && typeof content === "object" && typeof content.$case === "string") {
    if (content.$case === "text") return (content.text && content.text.text) || "";
    if (content.$case === "snapReply" && content.snapReply && content.snapReply.replyContent && content.snapReply.replyContent.$case === "replyText") {
      return (content.snapReply.replyContent.replyText && content.snapReply.replyContent.replyText.text) || "";
    }
    if (content.$case === "note") return (content.note && content.note.text) || "";
    return "";
  }
  if (content && typeof content.length === "number" && content.length > 0) {
    try { return decodeProtoText(content).text; } catch (error) { return ""; }
  }
  return "";
};
// Export keys are Cloakchat hints; module discovery uses the stable source
// strings above, with a single-function fallback when a minified key changes.
const helperSpecs = [
  ["getSnapDoc", ["chat_snap_play_once_missing_duration", "ViewableOnWeb"], "_Q"],
  ["toMediaReference", ["Please ensure video uses H264 encoding", "get_audio_info_attempt"], "pU"],
  ["getMediaLayers", ["snapdoc_media_missing_list_id"], "z"],
  ["importKey", ["crypto.subtle.importKey", "AES-CBC"], "Am"],
  ["downloadAndDecrypt", ["media_download_total_latency", "forceRefresh=True"], "V"],
  ["unzipSnap", ["Please ensure video uses H264 encoding", "get_audio_info_attempt"], "qe"]
];
const resolveFunctionExport = (mod, exportKey) => {
  if (!mod) return null;
  const direct = mod[exportKey];
  if (typeof direct === "function") return direct;
  let functions = [];
  try {
    functions = Object.keys(mod)
      .map((key) => mod[key])
      .filter((value) => typeof value === "function");
  } catch (error) {
    functions = [];
  }
  // If a bundle renames the minified export key but exposes only one
  // function from the module, it is still unambiguous after source-string
  // module discovery. Multi-export modules keep the Cloakchat key hint.
  return functions.length === 1 ? functions[0] : null;
};
const getHelpers = () => {
  if (cache.helpers) return cache.helpers;
  const req = getRequire();
  const helpers = {};
  const missing = [];
  if (req == null) {
    for (const spec of helperSpecs) missing.push(spec[0]);
    cache.helpers = { ok: false, helpers, missing, reason: "not_snapchat" };
    return cache.helpers;
  }
  for (const spec of helperSpecs) {
    const name = spec[0];
    const needles = spec[1];
    const exportKey = spec[2];
    try {
      const moduleId = findModuleId(needles);
      if (moduleId == null) { missing.push(name); continue; }
      const mod = req(moduleId);
      const fn = resolveFunctionExport(mod, exportKey);
      if (typeof fn === "function") helpers[name] = fn;
      else missing.push(name);
    } catch (error) {
      missing.push(name);
    }
  }
  cache.helpers = { ok: missing.length === 0, helpers, missing, reason: missing.length === 0 ? "" : "helpers_missing" };
  return cache.helpers;
};
const isMapLike = (value) => Boolean(value) && typeof value.get === "function" && typeof value.entries === "function";
const getFeedMap = (state) => {
  const feed = state && state.messaging ? state.messaging.feed : null;
  const map = new Map();
  if (!feed) return map;
  const entries = isMapLike(feed) ? Array.from(feed.entries()) : Object.entries(feed);
  for (const entry of entries) {
    const key = String(entry[0]);
    const item = entry[1];
    if (!item) continue;
    const cid = item.conversationId ? (item.conversationId.str || idOf(item.conversationId)) : key;
    if (cid) map.set(String(cid), item);
    map.set(key, item);
  }
  return map;
};
const getPublicUsers = (state) => {
  const users = new Map();
  const raw = state && state.user ? state.user.publicUsers : null;
  if (!raw) return users;
  const entries = isMapLike(raw) ? Array.from(raw.entries()) : Object.entries(raw);
  for (const entry of entries) {
    const id = idOf(entry[0]);
    if (id && entry[1]) users.set(id, entry[1]);
  }
  return users;
};
const getConversationEntry = (state, convId) => {
  const convs = state && state.messaging ? state.messaging.conversations : null;
  if (!convs) return null;
  if (isMapLike(convs)) {
    const direct = convs.get(convId);
    if (direct) return { key: convId, conv: direct };
    for (const entry of convs.entries()) {
      const key = String(entry[0]);
      const conv = entry[1];
      if (key === convId || (conv && conv.conversation && conv.conversation.conversationId && conv.conversation.conversationId.str === convId)) {
        return { key, conv };
      }
    }
    return null;
  }
  if (convs[convId]) return { key: convId, conv: convs[convId] };
  for (const key of Object.keys(convs)) {
    const conv = convs[key];
    if (conv && conv.conversation && conv.conversation.conversationId && conv.conversation.conversationId.str === convId) {
      return { key, conv };
    }
  }
  return null;
};
const conversationMessages = (conv) => {
  if (!conv || !conv.messages) return [];
  if (isMapLike(conv.messages)) return Array.from(conv.messages.values());
  if (Array.isArray(conv.messages)) return conv.messages;
  return Object.values(conv.messages);
};
const findMessage = (conv, messageId) => {
  for (const message of conversationMessages(conv)) {
    if (!message || !message.descriptor) continue;
    if (idOf(message.descriptor.messageId) === String(messageId)) return message;
  }
  return null;
};
const resolveSerializedConversationId = (state, convId) => {
  const entry = getConversationEntry(state, convId);
  const feedMap = getFeedMap(state);
  if (entry && entry.conv) {
    if (entry.conv.conversation && entry.conv.conversation.conversationId) return entry.conv.conversation.conversationId;
    if (entry.conv.conversationId) return entry.conv.conversationId;
  }
  const feedItem = feedMap.get(convId);
  if (feedItem && feedItem.conversationId) return feedItem.conversationId;
  for (const item of feedMap.values()) {
    if (item && item.conversationId && item.conversationId.str === convId) return item.conversationId;
  }
  return null;
};
const selfMessageIds = (state, conversationId, selfId) => {
  const ids = new Set();
  const entry = getConversationEntry(state, conversationId);
  if (!entry || !entry.conv) return ids;
  for (const message of conversationMessages(entry.conv)) {
    if (!message || !message.descriptor) continue;
    if (idOf(message.senderId) !== selfId) continue;
    const id = idOf(message.descriptor.messageId);
    if (id) ids.add(id);
  }
  return ids;
};
const findNewSelfMessageId = async (store, conversationId, beforeIds, selfId, predicate, timeoutMs) => {
  const deadline = Date.now() + Math.max(0, timeoutMs);
  for (;;) {
    try {
      const freshState = store.getState();
      const entry = getConversationEntry(freshState, conversationId);
      if (entry && entry.conv) {
        const candidates = [];
        for (const message of conversationMessages(entry.conv)) {
          if (!message || !message.descriptor) continue;
          if (idOf(message.senderId) !== selfId) continue;
          const id = idOf(message.descriptor.messageId);
          if (!id || beforeIds.has(id)) continue;
          if (predicate && !predicate(message)) continue;
          candidates.push({ id, at: toMillis(message.metadata && message.metadata.createdAt) });
        }
        candidates.sort((a, b) => (a.at - b.at) || String(a.id).localeCompare(String(b.id)));
        if (candidates.length > 0) return candidates[0].id;
      }
    } catch (error) {}
    if (Date.now() >= deadline) return "";
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};
`;

/** Lightweight identity/store readiness probe used by start and login verify. */
export function identityScript(): string {
  return `
${PRELUDE}
const store = getStore();
if (!store) {
  const req = getRequire();
  return {
    ok: false,
    reason: req == null ? "not_snapchat" : "store_missing",
    authenticated: false,
    userId: "",
    displayName: "",
    username: ""
  };
}
let state = null;
try { state = store.getState(); } catch (error) { state = null; }
const auth = state && state.auth ? state.auth : {};
const userId = idOf(auth.userId);
const me = auth.me || {};
const user = me.userInfo || me;
const displayName = me.displayName || user.displayName || me.display_name || user.display_name || me.username || user.username || "";
const username = me.username || user.username || "";
const helperInfo = getHelpers();
return {
  ok: true,
  reason: userId ? "ok" : "unauthenticated",
  authenticated: Boolean(userId),
  userId,
  displayName,
  username,
  helperStatus: { ok: helperInfo.ok, missing: helperInfo.missing }
};
`;
}

/** Snapshot of loaded conversations and messages (metadata + decoded text only). */
export function snapshotScript(maxMessagesPerConversation = 200): string {
  const limit = Math.max(1, Math.min(1_000, Math.floor(maxMessagesPerConversation)));
  return `
${PRELUDE}
const store = getStore();
if (!store) {
  return { ok: false, reason: getRequire() == null ? "not_snapchat" : "store_missing" };
}
let state = null;
try { state = store.getState(); } catch (error) { return { ok: false, reason: "store_error" }; }
const auth = state && state.auth ? state.auth : {};
const selfId = idOf(auth.userId);
if (!selfId) return { ok: false, reason: "unauthenticated" };
const users = getPublicUsers(state);
const feedMap = getFeedMap(state);
const convsRaw = state.messaging ? state.messaging.conversations : null;
if (!convsRaw) return { ok: true, userId: selfId, conversations: [] };
const entries = isMapLike(convsRaw) ? Array.from(convsRaw.entries()) : Object.entries(convsRaw);
const conversations = [];
for (const entry of entries) {
  let key = String(entry[0]);
  let conv = entry[1];
  if (!conv) continue;
  const convUuid = (conv.conversation && conv.conversation.conversationId && conv.conversation.conversationId.str) || key;
  const feedItem = feedMap.get(convUuid) || feedMap.get(key) || null;
  const participantIds = [];
  const pushId = (value) => {
    const id = idOf(value);
    if (id && !participantIds.includes(id)) participantIds.push(id);
  };
  if (feedItem && Array.isArray(feedItem.participants)) {
    for (const participant of feedItem.participants) pushId(participant);
  }
  if (conv.conversation && Array.isArray(conv.conversation.participants)) {
    for (const participant of conv.conversation.participants) pushId(participant);
  }
  const participants = participantIds.map((id) => {
    const pub = users.get(id) || {};
    return {
      id,
      name: pub.display_name || pub.displayName || pub.username || "",
      username: pub.username || ""
    };
  });
  const messages = [];
  for (const message of conversationMessages(conv)) {
    if (!message || !message.descriptor) continue;
    const metadata = message.metadata || {};
    if (metadata.tombstone) continue;
    const id = idOf(message.descriptor.messageId);
    if (!id) continue;
    const mc = message.messageContent || {};
    const senderId = idOf(message.senderId);
    const quoted = mc.quotedMessage || null;
    const remoteRefs = Array.isArray(mc.remoteMediaReferences) ? mc.remoteMediaReferences : [];
    messages.push({
      id,
      senderId,
      senderName: (users.get(senderId) && (users.get(senderId).display_name || users.get(senderId).displayName || users.get(senderId).username)) || "",
      createdAt: toMillis(metadata.createdAt),
      contentType: Number(mc.contentType || 0),
      text: messageText(message),
      hasMedia: remoteRefs.length > 0,
      remoteMediaCount: remoteRefs.length,
      quotedId: quoted ? (idOf(quoted.content && quoted.content.messageId) || idOf(quoted.messageId)) : "",
      quotedSenderId: quoted ? idOf(quoted.content && quoted.content.senderId) : ""
    });
  }
  messages.sort((a, b) => (a.createdAt - b.createdAt) || String(a.id).localeCompare(String(b.id)));
  const trimmed = messages.length > ${limit} ? messages.slice(messages.length - ${limit}) : messages;
  if (trimmed.length === 0 && participants.length === 0 && !feedItem) continue;
  const others = participants.filter((participant) => participant.id !== selfId);
  const single = others.length === 1 ? others[0] : null;
  const title = (feedItem && feedItem.conversationTitle) || (single && (single.name || single.username)) || (others.length > 1 ? "Group chat" : "Snapchat");
  const lastAt = trimmed.length > 0 ? trimmed[trimmed.length - 1].createdAt : 0;
  conversations.push({
    id: convUuid,
    title,
    kind: others.length > 1 ? "group" : "direct",
    participants,
    messages: trimmed,
    lastAt
  });
}
conversations.sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
return {
  ok: true,
  userId: selfId,
  conversations: conversations.slice(0, 250)
};
`;
}

/**
 * Resolve + download + decrypt one inbound media message. Snaps arrive as a
 * zip of media~ and overlay~; an image overlay is composited with canvas when
 * possible, otherwise the media layer alone is returned. This never calls the
 * Snapchat player, so the sender does not see an Opened receipt.
 */
export function decryptMediaScript(): string {
  return `
${PRELUDE}
const request = arg || {};
const conversationId = String(request.conversationId || "");
const messageId = String(request.messageId || "");
const maxBytes = Number(request.maxBytes || 0);
const store = getStore();
if (!store) return { ok: false, reason: "store_missing" };
let state = null;
try { state = store.getState(); } catch (error) { return { ok: false, reason: "store_error" }; }
const entry = getConversationEntry(state, conversationId);
if (!entry) return { ok: false, reason: "conversation_not_found" };
const message = findMessage(entry.conv, messageId);
if (!message) return { ok: false, reason: "message_not_found" };
const mc = message.messageContent || {};
const contentType = Number(mc.contentType || 0);
const remoteRefs = Array.isArray(mc.remoteMediaReferences) ? mc.remoteMediaReferences : [];
if (remoteRefs.length === 0) return { ok: false, reason: "payload_less" };
const remote = remoteRefs[0];
if (!remote || !Array.isArray(remote.mediaReferences) || remote.mediaReferences.length === 0) {
  return { ok: false, reason: "payload_less" };
}
const helperInfo = getHelpers();
if (!helperInfo.ok) {
  return { ok: false, reason: "helpers_missing", missing: helperInfo.missing };
}
const h = helperInfo.helpers;
let snapDoc = null;
try { snapDoc = h.getSnapDoc(message); } catch (error) { snapDoc = null; }
if (!snapDoc) return { ok: false, reason: "snapdoc_missing" };
let layers = [];
try {
  const resolved = Object.assign({}, snapDoc, {
    mediaReferences: remote.mediaReferences.map((reference) => h.toMediaReference(reference))
  });
  layers = h.getMediaLayers(resolved) || [];
} catch (error) {
  layers = [];
}
if (!layers.length) return { ok: false, reason: "media_unavailable" };
const layer = layers.find((item) => item && item.mediaMetadata && item.mediaReference && item.mediaMetadata.type !== "Overlay") || layers[0];
if (!layer || !layer.mediaMetadata || !layer.mediaReference) {
  return { ok: false, reason: "media_unavailable" };
}
const encryption = layer.mediaMetadata.encryptionInfo || {};
if (!encryption.key || !encryption.iv) return { ok: false, reason: "media_unavailable" };
const contexts = contentType === 1 ? ["chat_snap"] : ["chat_media", "chat_snap"];
let buffer = null;
let lastError = "";
for (const context of contexts) {
  try {
    const cryptoKey = await h.importKey(encryption.key, encryption.iv);
    buffer = await h.downloadAndDecrypt(layer.mediaReference.contentObject, context, cryptoKey);
    if (buffer) break;
  } catch (error) {
    lastError = (error && error.name) || "error";
  }
}
if (!buffer) return { ok: false, reason: "download_failed", error: lastError };
const isZip = (input) => {
  const head = new Uint8Array(input, 0, Math.min(4, input.byteLength));
  return head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
};
if (!isZip(buffer) && maxBytes > 0 && buffer.byteLength > maxBytes) {
  return { ok: false, reason: "too_large" };
}
const sniffMime = (bytes, fallback) => {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes.length >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return "image/gif";
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
  if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) return "video/mp4";
  return fallback;
};
let overlay = null;
let mergedOverlay = false;
if (isZip(buffer)) {
  try {
    const unzipped = await h.unzipSnap(buffer);
    if (!unzipped || !unzipped.mediaArrayBuffer) return { ok: false, reason: "unzip_failed" };
    buffer = unzipped.mediaArrayBuffer;
    if (maxBytes > 0 && buffer.byteLength > maxBytes) return { ok: false, reason: "too_large" };
    overlay = unzipped.overlayArrayBuffer || null;
    if (overlay && maxBytes > 0 && overlay.byteLength > maxBytes) overlay = null;
  } catch (error) {
    return { ok: false, reason: "unzip_failed" };
  }
}
let bytes = new Uint8Array(buffer);
let isVideo = layer.mediaMetadata.type === "Video" || sniffMime(bytes, "") === "video/mp4";
let mime = isVideo ? "video/mp4" : sniffMime(bytes, "image/jpeg");
if (overlay && !isVideo && typeof createImageBitmap === "function" && typeof OffscreenCanvas === "function") {
  try {
    const mainBitmap = await createImageBitmap(new Blob([bytes], { type: mime }));
    const overlayBitmap = await createImageBitmap(new Blob([overlay], { type: "image/png" }));
    const canvas = new OffscreenCanvas(mainBitmap.width, mainBitmap.height);
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.drawImage(mainBitmap, 0, 0);
      ctx.drawImage(overlayBitmap, 0, 0, mainBitmap.width, mainBitmap.height);
      const blob = await canvas.convertToBlob({ type: "image/png" });
      buffer = await blob.arrayBuffer();
      bytes = new Uint8Array(buffer);
      mime = "image/png";
      mergedOverlay = true;
    }
  } catch (error) {
    mergedOverlay = false;
  }
}
if (maxBytes > 0 && bytes.length > maxBytes) return { ok: false, reason: "too_large" };
let binary = "";
const chunkSize = 0x8000;
for (let index = 0; index < bytes.length; index += chunkSize) {
  binary += String.fromCharCode.apply(null, bytes.subarray(index, index + chunkSize));
}
return {
  ok: true,
  mediaBase64: btoa(binary),
  mime,
  kind: isVideo ? "video" : "image",
  isVideo,
  mergedOverlay,
  bytes: bytes.length
};
`;
}

/** Send a text message through the store's own sendTextMessage helper. */
export function sendTextScript(): string {
  return `
${PRELUDE}
const request = arg || {};
const conversationId = String(request.conversationId || "");
const text = String(request.text || "");
const messageId = String(request.messageId || "");
const quotedId = request.quotedId == null ? "" : String(request.quotedId);
const waitRaw = Number(request.resultWaitMs);
const correlationTimeout = Number.isFinite(waitRaw) && waitRaw >= 0 ? waitRaw : 1500;
const store = getStore();
if (!store) return { ok: false, reason: "store_missing" };
let state = null;
try { state = store.getState(); } catch (error) { return { ok: false, reason: "store_error" }; }
const api = state && state.messaging ? state.messaging : null;
if (!api || typeof api.sendTextMessage !== "function") {
  return { ok: false, reason: "send_text_unavailable" };
}
const target = resolveSerializedConversationId(state, conversationId);
if (!target) return { ok: false, reason: "conversation_not_found" };
const selfId = idOf(state.auth && state.auth.userId);
const beforeIds = selfMessageIds(state, conversationId, selfId);
// Live-bundle investigation (Snapchat Web): sendTextMessage's third argument
// messageId is forwarded as the content's quotedMessageId; the new message id
// is generated internally. Pass the quoted id only when replying, never as the
// new message id.
let options;
if (quotedId) {
  if (!/^\\d+$/.test(quotedId)) return { ok: false, reason: "invalid_quote" };
  try { options = { messageId: BigInt(quotedId) }; } catch (error) { options = undefined; }
}
try {
  const result = options === undefined
    ? await api.sendTextMessage(target, text)
    : await api.sendTextMessage(target, text, options);
  let rid = idOf(result && result.descriptor && result.descriptor.messageId) || idOf(result && result.messageId) || idOf(result && result.id);
  let confirmed = rid !== "";
  if (!rid) {
    rid = await findNewSelfMessageId(store, conversationId, beforeIds, selfId, (message) => messageText(message) === text, correlationTimeout);
    if (rid) confirmed = true;
  }
  if (!rid) rid = messageId;
  return { ok: true, messageId: rid, confirmed };
} catch (error) {
  return {
    ok: false,
    reason: "send_failed",
    error: (error && error.name) || "Error",
    detail: String((error && error.message) || error || "").slice(0, 200)
  };
}
`;
}

/** Send an image/video as Snapchat chat media through sendMediaMessage. */
export function sendMediaScript(): string {
  return `
${PRELUDE}
const request = arg || {};
const conversationId = String(request.conversationId || "");
const fileName = String(request.fileName || "file");
const mimeType = String(request.mimeType || "application/octet-stream");
const clientToken = String(request.clientToken || "");
const waitRaw = Number(request.resultWaitMs);
const correlationTimeout = Number.isFinite(waitRaw) && waitRaw >= 0 ? waitRaw : 1500;
const store = getStore();
if (!store) return { ok: false, reason: "store_missing" };
let state = null;
try { state = store.getState(); } catch (error) { return { ok: false, reason: "store_error" }; }
const api = state && state.messaging ? state.messaging : null;
if (!api || typeof api.sendMediaMessage !== "function") {
  return { ok: false, reason: "send_media_unavailable" };
}
const target = resolveSerializedConversationId(state, conversationId);
if (!target) return { ok: false, reason: "conversation_not_found" };
const binary = atob(String(request.mediaBase64 || ""));
const bytes = new Uint8Array(binary.length);
for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
const file = new File([bytes], fileName, { type: mimeType });
if (mimeType.indexOf("video/") === 0) {
  try {
    const uploadTypesId = findModuleId(["\\"image/gif\\":[]", "sendMediaMessage"]);
    if (uploadTypesId != null) {
      const mod = getRequire()(uploadTypesId);
      const uploadTypes = Object.values(mod || {}).find((value) => value && value["image/gif"] != null && value["image/png"] != null);
      if (uploadTypes) {
        for (const type of ["video/mp4", "video/quicktime", "video/webm"]) {
          if (uploadTypes[type] == null) uploadTypes[type] = [];
        }
      }
    }
  } catch (error) {}
}
const selfId = idOf(state.auth && state.auth.userId);
const beforeIds = selfMessageIds(state, conversationId, selfId);
try {
  const result = await api.sendMediaMessage({ phoneNumbers: [], conversations: [target], stories: [], massSnaps: [] }, [file]);
  let foundId = idOf(result && result.descriptor && result.descriptor.messageId) || idOf(result && result.messageId) || idOf(result && result.id);
  let confirmed = foundId !== "";
  if (!foundId) {
    foundId = await findNewSelfMessageId(
      store,
      conversationId,
      beforeIds,
      selfId,
      (message) => {
        const messageContent = (message && message.messageContent) || {};
        const refs = Array.isArray(messageContent.remoteMediaReferences) ? messageContent.remoteMediaReferences : [];
        return Number(messageContent.contentType || 0) === 3 || refs.length > 0;
      },
      correlationTimeout
    );
    if (foundId) confirmed = true;
  }
  return { ok: true, messageId: foundId || clientToken, confirmed };
} catch (error) {
  return {
    ok: false,
    reason: "send_failed",
    error: (error && error.name) || "Error",
    detail: String((error && error.message) || error || "").slice(0, 200)
  };
}
`;
}
