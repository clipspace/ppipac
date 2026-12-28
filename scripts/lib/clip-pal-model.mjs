// Direct model-provider client for clip pal.
//
// Why this exists: clip pal used to shell out to `opencode run`, which brought
// a whole opencode session (model-switch notices, prompt scaffolding, a private
// server process) into the loop. This module talks to the providers itself,
// using the *same* configuration opencode uses:
//
// - the primary model and the fallback chain come from
//   ~/.config/opencode/opencode.jsonc plus the subq-fallback plugin options,
// - provider base URLs come from opencode's models catalog (or the config),
// - API keys / OAuth access tokens come from opencode's credential store
//   (~/.local/share/opencode/opencode.db, or the legacy auth.json).
//
// Secrets only live in memory here: nothing is written to disk, logged or
// returned to the caller. Log lines carry {provider, model, status} and never
// a response body.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";

/* ------------------------------------------------------------------------- */
/* Read-only SQLite access (shared with the agent loop)                       */
/* ------------------------------------------------------------------------- */

/**
 * Run one parameterised, read-only query and return rows as objects.
 *
 * The file is opened through a `mode=ro` URI, so a bug here cannot take the
 * write lock or modify the live database; WAL readers still see committed rows.
 */
export function sqliteQuery(dbPath, sql, params = []) {
  const script = [
    "import json, sqlite3, sys",
    "db, sql, params = sys.argv[1], sys.argv[2], json.loads(sys.argv[3])",
    'conn = sqlite3.connect(f"file:{db}?mode=ro", uri=True, timeout=2)',
    "conn.row_factory = sqlite3.Row",
    "rows = [dict(row) for row in conn.execute(sql, params)]",
    "print(json.dumps(rows))",
  ].join("\n");
  const result = spawnSync(
    "python3",
    ["-c", script, pathToFileURL(dbPath).pathname, sql, JSON.stringify(params)],
    { encoding: "utf8", timeout: 15_000 },
  );
  if (result.error) {
    throw new Error(`sqlite helper failed: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`sqlite helper exited ${result.status}: ${(result.stderr || "").trim()}`);
  }
  return JSON.parse(result.stdout || "[]");
}

/* ------------------------------------------------------------------------- */
/* JSONC                                                                     */
/* ------------------------------------------------------------------------- */

/**
 * Parse the JSON-with-comments dialect opencode configs use: line comments,
 * block comments and trailing commas. Strings are copied verbatim, so a `//`
 * inside a value survives.
 */
export function parseJsonc(text) {
  let out = "";
  let string = false;
  let escape = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (string) {
      out += char;
      if (escape) escape = false;
      else if (char === "\\") escape = true;
      else if (char === '"') string = false;
      continue;
    }
    if (char === '"') {
      string = true;
      out += char;
      continue;
    }
    if (char === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      out += "\n";
      continue;
    }
    if (char === "/" && text[i + 1] === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i += 1;
      i += 1;
      continue;
    }
    if (char === ",") {
      // A trailing comma may still be followed by whitespace or a comment.
      let next = i + 1;
      for (;;) {
        while (next < text.length && /\s/.test(text[next])) next += 1;
        if (text[next] === "/" && text[next + 1] === "/") {
          while (next < text.length && text[next] !== "\n") next += 1;
        } else if (text[next] === "/" && text[next + 1] === "*") {
          next += 2;
          while (next < text.length && !(text[next] === "*" && text[next + 1] === "/")) next += 1;
          next += 2;
        } else {
          break;
        }
      }
      if (text[next] === "}" || text[next] === "]") continue;
    }
    out += char;
  }
  return JSON.parse(out);
}

function readJsoncFile(path) {
  if (!path || !existsSync(path)) return {};
  return parseJsonc(readFileSync(path, "utf8"));
}

/* ------------------------------------------------------------------------- */
/* Model chain                                                               */
/* ------------------------------------------------------------------------- */

// Same ordered chain as the subq-fallback plugin's DEFAULT_CHAIN. The
// opencode.jsonc plugin options normally override it; this is only the
// fallback when the config does not carry a chain.
export const DEFAULT_CHAIN = [
  "opencode/deepseek-v4.1-flash-free",
  "nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b",
  "tokenrouter/deepseek/deepseek-v4.1-flash-1214-free",
  "openrouter/nvidia/nemotron-3.5-super-vl:free",
  "orcarouter/z-ai/glm-5.3-flash-free",
];

// Public defaults for the providers this loop knows about. The runtime
// catalog/config value wins; these keep a fresh install working.
export const DEFAULT_BASE_URLS = {
  opencode: "https://opencode.ai/inference/openai/v1",
  tokenrouter: "https://api.tokenrouter.com/v1",
  orcarouter: "https://api.orcarouter.ai/v1",
  subq: "https://api.subq.ai/v1",
  nvidia: "https://integrate.api.nvidia.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
};

/** "provider/model/id" -> {providerID, id}; only the first slash splits. */
export function parseModelRef(ref) {
  if (typeof ref !== "string") return null;
  const slash = ref.indexOf("/");
  if (slash <= 0 || slash === ref.length - 1) return null;
  return { providerID: ref.slice(0, slash), id: ref.slice(slash + 1) };
}

function modelKey(ref) {
  return `${ref.providerID}/${ref.id}`;
}

/**
 * Primary model first, then the subq-fallback chain, de-duplicated.
 * The chain option is read from the plugin entry, exactly like opencode does.
 */
export function modelChain(config) {
  const primary = parseModelRef(config?.model);
  let chain = null;
  const plugins = Array.isArray(config?.plugins) ? config.plugins : [];
  for (const plugin of plugins) {
    const pkg = typeof plugin === "string" ? plugin : plugin?.package;
    if (typeof pkg !== "string" || !/(^|\/)subq-fallback\/?$/.test(pkg)) continue;
    const raw = plugin?.options?.chain;
    if (!Array.isArray(raw)) continue;
    const parsed = raw.map(parseModelRef);
    if (parsed.length > 0 && parsed.every(Boolean)) chain = parsed;
  }
  const refs = [primary, ...(chain ?? DEFAULT_CHAIN.map(parseModelRef))].filter(Boolean);
  const seen = new Set();
  return refs.filter((ref) => {
    const key = modelKey(ref);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/* ------------------------------------------------------------------------- */
/* opencode config, credentials and provider metadata                        */
/* ------------------------------------------------------------------------- */

export function opencodePaths(env = process.env) {
  const home = env.HOME || homedir();
  const dataDir = env.OPENCODE_DATA_HOME || join(home, ".local/share/opencode");
  return {
    config: env.OPENCODE_CONFIG || join(home, ".config/opencode/opencode.jsonc"),
    db: env.OPENCODE_DB || join(dataDir, "opencode.db"),
    auth: env.OPENCODE_AUTH || join(dataDir, "auth.json"),
  };
}

function providerConfig(config, providerID) {
  const providers = config?.provider || config?.providers || {};
  return providers?.[providerID] || {};
}

/**
 * Credentials by provider. The legacy auth.json wins when it exists; newer
 * opencode keeps them in the `credential` table (active row, newest first).
 */
export function readAuthEntries({ authPath, dbPath } = {}) {
  const entries = new Map();
  if (authPath && existsSync(authPath)) {
    const parsed = JSON.parse(readFileSync(authPath, "utf8"));
    for (const [providerID, entry] of Object.entries(parsed || {})) {
      if (entry && typeof entry === "object") entries.set(providerID, entry);
    }
    return entries;
  }
  if (!dbPath || !existsSync(dbPath)) return entries;
  const rows = sqliteQuery(
    dbPath,
    "SELECT integration_id, value FROM credential WHERE active = 1 ORDER BY time_updated DESC",
  );
  for (const row of rows) {
    if (entries.has(row.integration_id)) continue;
    try {
      entries.set(row.integration_id, JSON.parse(row.value));
    } catch {
      // A malformed row is not a key; skip it without echoing the value.
    }
  }
  return entries;
}

/**
 * The bearer token for one credential entry, or a reason it cannot be used.
 * Never return the token in `reason`.
 */
export function credentialKey(entry, now = Date.now()) {
  if (!entry || typeof entry !== "object") return { key: null, reason: "no credential" };
  if (entry.type === "api") {
    return typeof entry.key === "string" && entry.key
      ? { key: entry.key }
      : { key: null, reason: "empty api key" };
  }
  if (entry.type === "oauth") {
    if (typeof entry.access !== "string" || !entry.access) {
      return { key: null, reason: "no oauth access token" };
    }
    // Do not refresh: a refresh would rotate opencode's own token. An expired
    // one just skips this provider.
    if (typeof entry.expires === "number" && entry.expires <= now + 60_000) {
      return { key: null, reason: "oauth token expired" };
    }
    return { key: entry.access };
  }
  if (typeof entry.key === "string" && entry.key) return { key: entry.key };
  return { key: null, reason: `unsupported credential type: ${entry.type || "unknown"}` };
}

/** Decode opencode's models.dev catalog blob (gzip + base64). */
export function decodeCatalog(encoded) {
  if (typeof encoded !== "string") return [];
  try {
    const catalog = JSON.parse(encoded);
    if (typeof catalog?.base !== "string") return [];
    const decoded = JSON.parse(gunzipSync(Buffer.from(catalog.base, "base64")).toString("utf8"));
    return Array.isArray(decoded) ? decoded : [];
  } catch {
    return [];
  }
}

export function readCatalog({ dbPath } = {}) {
  if (!dbPath || !existsSync(dbPath)) return [];
  // opencode moved the catalog key from v7 to v9; read the newest present.
  for (const key of ["models-dev:v9:catalog", "models-dev:v7:catalog"]) {
    try {
      const rows = sqliteQuery(dbPath, "SELECT value FROM kv WHERE key = ?", [key]);
      const catalog = decodeCatalog(rows[0]?.value);
      if (catalog.length > 0) return catalog;
    } catch {
      // Missing kv table / older db: try the next key or return [].
    }
  }
  return [];
}

function catalogEntry(catalog, providerID, modelID) {
  const provider = catalog.find((entry) => entry?.info?.id === providerID);
  if (!provider) return { provider: null, model: null };
  const models = Array.isArray(provider.models) ? provider.models : [];
  const model = models.find((entry) => entry?.id === modelID) || null;
  return { provider: provider.info, model };
}

/**
 * Whether the catalog/config says a model accepts image input.
 * Returns true/false when known, or null when the metadata is absent so the
 * caller can still try a vision request and fall back on failure.
 */
export function modelSupportsVision(modelInfo) {
  if (!modelInfo || typeof modelInfo !== "object") return null;
  const input =
    modelInfo.capabilities?.input ?? modelInfo.modalities?.input ?? modelInfo.input;
  if (Array.isArray(input)) {
    return input.some((entry) => /image/i.test(String(entry)));
  }
  if (typeof modelInfo.attachment === "boolean") return modelInfo.attachment;
  if (typeof modelInfo.vision === "boolean") return modelInfo.vision;
  if (typeof modelInfo.capabilities?.vision === "boolean") {
    return modelInfo.capabilities.vision;
  }
  return null;
}

/** Models worth trying for a multimodal request (unknown is optimistic). */
export function visionCapableModels(models) {
  return (models || []).filter((entry) => entry && entry.vision !== false);
}

/** Responses API only when the model/provider package says so. */
export function apiKind(providerInfo, modelInfo) {
  const pkg = modelInfo?.package || providerInfo?.package || "";
  return /\/responses(\/|$)/.test(pkg) ? "responses" : "chat";
}

function resolveModelEntry(ref, { config, auth, catalog, now }) {
  const { provider: providerInfo, model: modelInfo } = catalogEntry(
    catalog,
    ref.providerID,
    ref.id,
  );
  const provider = providerConfig(config, ref.providerID);
  const configuredModel = provider?.models?.[ref.id];
  const baseURL =
    provider?.options?.baseURL ||
    provider?.baseURL ||
    providerInfo?.settings?.baseURL ||
    DEFAULT_BASE_URLS[ref.providerID] ||
    null;
  const { key, reason } = credentialKey(auth.get(ref.providerID), now);
  const vision =
    configuredModel && typeof configuredModel === "object"
      ? modelSupportsVision(configuredModel) ?? modelSupportsVision(modelInfo)
      : modelSupportsVision(modelInfo);
  return {
    provider: ref.providerID,
    model: ref.id,
    baseURL: baseURL ? String(baseURL).replace(/\/+$/, "") : null,
    apiKey: key,
    reason: baseURL ? reason : "no base URL",
    kind: apiKind(providerInfo, modelInfo),
    vision,
  };
}

/**
 * Resolve the chain into callable entries. Entries without a usable key or
 * base URL stay in the list with a `reason`, so the caller can log a clear
 * skip line instead of silently dropping a provider.
 *
 * Returns `{ models, visionModels }`: `models` is the normal text chain and
 * `visionModels` is the image-request chain. CLIP_PAL_VISION_MODEL (e.g.
 * "opencode/subq-savant-1.4-free") only prepends to the vision chain; it never
 * becomes the primary model for text requests.
 */
export function loadModelChains({ env = process.env, now = Date.now() } = {}) {
  const paths = opencodePaths(env);
  const config = readJsoncFile(paths.config);
  const auth = readAuthEntries({ authPath: paths.auth, dbPath: paths.db });
  const catalog = readCatalog({ dbPath: paths.db });
  const refs = modelChain(config);
  const resolve = (ref) => resolveModelEntry(ref, { config, auth, catalog, now });
  const models = refs.map(resolve);
  const visionCapable = models.filter((entry) => entry.vision !== false);
  const override = parseModelRef(env.CLIP_PAL_VISION_MODEL);
  if (!override) return { models, visionModels: visionCapable };
  const key = modelKey(override);
  const existing = models.find((entry) => `${entry.provider}/${entry.model}` === key);
  const head = existing || resolve(override);
  return {
    models,
    // The explicit override is always tried first for image requests, even if
    // the catalog's vision flag is missing or says false.
    visionModels: [head, ...visionCapable.filter((entry) => entry !== head)],
  };
}

/** Normal text model chain (never polluted by CLIP_PAL_VISION_MODEL). */
export function loadModels(options = {}) {
  return loadModelChains(options).models;
}

/** Image-request chain with CLIP_PAL_VISION_MODEL first when configured. */
export function loadVisionModels(options = {}) {
  return loadModelChains(options).visionModels;
}

/* ------------------------------------------------------------------------- */
/* Fallback decision                                                         */
/* ------------------------------------------------------------------------- */

// Mirrors subq-fallback/index.js: rate limit / overload / auth are retryable.
export const UNUSABLE_STATUS = new Set([401, 403, 429, 502, 503, 529]);
// With images attached, these request-level rejections usually mean the model
// is text-only (or rejects multimodal content), so another model may work.
export const UNUSABLE_VISION_STATUS = new Set([400, 415, 422]);
const UNUSABLE_TYPES = new Set([
  "provider.rate-limit",
  "provider.overloaded",
  "AI.Error.Authentication",
]);
const UNUSABLE_TYPE = /rate.?limit|overload|auth/i;
const UNUSABLE_MESSAGE =
  /rate.?limit|quota|capacity|\blimited\b|too many requests|usage limit|credit|overload|forbidden|unauthorized|invalid api key|no access/i;

/**
 * One failure is `{status, type, message, network}`. Same rules as the
 * plugin: a listed status, an auth/rate-limit/overload type, a matching
 * message, or a transport failure. For image requests, 400/415/422 also fall
 * through to the next model; for text requests they stay final.
 */
export function isRetryable(failure, options = {}) {
  if (!failure || failure.ok) return false;
  const hasImages =
    typeof options === "boolean" ? options : Boolean(options?.hasImages);
  if (typeof failure.status === "number") {
    if (UNUSABLE_STATUS.has(failure.status)) return true;
    if (hasImages && UNUSABLE_VISION_STATUS.has(failure.status)) return true;
  }
  if (typeof failure.type === "string") {
    if (UNUSABLE_TYPES.has(failure.type)) return true;
    if (UNUSABLE_TYPE.test(failure.type)) return true;
  }
  if (failure.network) return true;
  const message = typeof failure.message === "string" ? failure.message : "";
  return UNUSABLE_MESSAGE.test(message);
}

/** Next model to try, or null when the chain is done or the error is final. */
export function nextModel(models, index, failure, options = {}) {
  if (!isRetryable(failure, options)) return null;
  return index + 1 < models.length ? index + 1 : null;
}

/* ------------------------------------------------------------------------- */
/* Provider calls                                                            */
/* ------------------------------------------------------------------------- */

export function endpointFor(entry) {
  const base = String(entry.baseURL || "").replace(/\/+$/, "");
  return `${base}${entry.kind === "responses" ? "/responses" : "/chat/completions"}`;
}

/** Chat-completions content parts: text plus image data URLs. */
export function buildChatContent(prompt, images = []) {
  if (!Array.isArray(images) || images.length === 0) return prompt;
  return [
    { type: "text", text: String(prompt ?? "") },
    ...images.map((image) => ({
      type: "image_url",
      image_url: {
        url: `data:${image.mimeType || image.mime || "image/jpeg"};base64,${image.base64}`,
      },
    })),
  ];
}

/** Responses API content parts for multimodal input. */
export function buildResponsesContent(prompt, images = []) {
  return [
    { type: "input_text", text: String(prompt ?? "") },
    ...images.map((image) => ({
      type: "input_image",
      image_url: `data:${image.mimeType || image.mime || "image/jpeg"};base64,${image.base64}`,
    })),
  ];
}

/** The request opencode would send for this model's API flavour. */
export function buildRequest(entry, { system, prompt, images = [] }) {
  const hasImages = Array.isArray(images) && images.length > 0;
  if (entry.kind === "responses") {
    const request = { model: entry.model, instructions: system, stream: false };
    if (hasImages) {
      request.input = [
        { role: "user", content: buildResponsesContent(prompt, images) },
      ];
    } else {
      request.input = prompt;
    }
    return request;
  }
  const messages = [];
  if (system) messages.push({ role: "system", content: system });
  messages.push({
    role: "user",
    content: hasImages ? buildChatContent(prompt, images) : prompt,
  });
  return { model: entry.model, messages, stream: false };
}

export function parseChatBody(body) {
  const content = body?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("");
  }
  return "";
}

export function parseResponsesBody(body) {
  if (typeof body?.output_text === "string" && body.output_text) return body.output_text;
  if (!Array.isArray(body?.output)) return "";
  const parts = [];
  for (const item of body.output) {
    if (item?.type !== "message" || !Array.isArray(item.content)) continue;
    for (const part of item.content) {
      if (typeof part?.text === "string") parts.push(part.text);
    }
  }
  return parts.join("");
}

/** Pull only the error type out of a body; the body itself is never logged. */
function errorType(text) {
  try {
    const body = JSON.parse(text);
    const type = body?.error?.type ?? body?.type;
    return typeof type === "string" ? type : null;
  } catch {
    return null;
  }
}

/**
 * One HTTP call. The result never carries the request body or the key:
 * `{ok, status, text}` or `{ok: false, status, type, message, network}`.
 */
export async function callProvider(entry, request, { timeoutMs = 180_000, fetchImpl = fetch } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  try {
    const response = await fetchImpl(endpointFor(entry), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${entry.apiKey}`,
      },
      body: JSON.stringify(buildRequest(entry, request)),
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        type: errorType(text),
        message: `HTTP ${response.status}`,
      };
    }
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return { ok: false, status: response.status, type: "invalid-json", message: "invalid JSON" };
    }
    const answer = entry.kind === "responses" ? parseResponsesBody(body) : parseChatBody(body);
    if (!answer.trim()) {
      return { ok: false, status: response.status, type: "empty", message: "empty answer" };
    }
    return { ok: true, status: response.status, text: answer };
  } catch (error) {
    const aborted = error?.name === "AbortError";
    return {
      ok: false,
      status: null,
      network: true,
      message: aborted ? "timeout" : error?.message || "network error",
    };
  } finally {
    clearTimeout(timer);
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Walk the chain: primary first, then each fallback while the error is
 * retryable. Providers without a key are skipped with one log line. Only
 * {provider, model, status} is ever logged.
 */
export async function runChain(
  models,
  request,
  { log = () => {}, delayMs = 2000, call = callProvider, wait = sleep, timeoutMs } = {},
) {
  const failures = [];
  const hasImages = Array.isArray(request?.images) && request.images.length > 0;
  let index = 0;
  while (index < models.length) {
    const entry = models[index];
    if (!entry.apiKey || !entry.baseURL) {
      log(`skip {provider: ${entry.provider}, model: ${entry.model}}: ${entry.reason || "unavailable"}`);
      index += 1;
      continue;
    }
    const result = await call(entry, request, { timeoutMs });
    if (result.ok) {
      log(`answered {provider: ${entry.provider}, model: ${entry.model}, status: ${result.status}}`);
      return { ok: true, text: result.text, entry };
    }
    const status = result.status ?? "network";
    failures.push(`${entry.provider}/${entry.model}: ${status}`);
    log(`model failed {provider: ${entry.provider}, model: ${entry.model}, status: ${status}}`);
    const next = nextModel(models, index, result, { hasImages });
    if (next === null) break;
    if (delayMs > 0) await wait(delayMs);
    index = next;
  }
  return {
    ok: false,
    error: failures.length
      ? `all providers failed (${failures.join(", ")})`
      : "no provider with a key",
  };
}
