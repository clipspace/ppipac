// Tests for scripts/lib/clip-pal-model.mjs.
//
// No external network and no real key: provider calls go to a local fake HTTP
// server, credentials are literals like "test-key".

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";

import {
  buildRequest,
  buildChatContent,
  buildResponsesContent,
  callProvider,
  credentialKey,
  decodeCatalog,
  isRetryable,
  loadModelChains,
  loadModels,
  loadVisionModels,
  DEFAULT_BASE_URLS,
  DEFAULT_CHAIN,
  modelChain,
  modelSupportsVision,
  nextModel,
  parseJsonc,
  runChain,
  UNUSABLE_STATUS,
  visionCapableModels,
} from "./lib/clip-pal-model.mjs";
import { buildSystemPrompt } from "./lib/clip-pal-prompt.mjs";

/* ------------------------------------------------------------------------- */
/* JSONC                                                                     */
/* ------------------------------------------------------------------------- */

test("parseJsonc: line comments, block comments and trailing commas", () => {
  const text = `{
    // primary model
    "model": "opencode/subq-savant-1.4-free",
    /* the chain */
    "chain": ["a/b", "c/d",],
    "url": "https://example.test/v1", // a // inside a string survives
  }`;
  assert.deepEqual(parseJsonc(text), {
    model: "opencode/subq-savant-1.4-free",
    chain: ["a/b", "c/d"],
    url: "https://example.test/v1",
  });
});

test("parseJsonc: string with comment markers is untouched", () => {
  assert.deepEqual(parseJsonc('{"a":"// not a comment","b":"/* nor this */"}'), {
    a: "// not a comment",
    b: "/* nor this */",
  });
});

/* ------------------------------------------------------------------------- */
/* Chain                                                                     */
/* ------------------------------------------------------------------------- */

test("modelChain: primary first, then the subq-fallback plugin chain", () => {
  const chain = modelChain({
    model: "opencode/subq-savant-1.4-free",
    plugins: [
      { package: "/home/x/.config/opencode/plugins/path-guard" },
      {
        package: "/home/x/.config/opencode/plugins/subq-fallback",
        options: { chain: ["opencode/deepseek-v4.1-flash-free", "tokenrouter/deepseek/x"] },
      },
    ],
  });
  assert.deepEqual(
    chain.map((ref) => `${ref.providerID}/${ref.id}`),
    ["opencode/subq-savant-1.4-free", "opencode/deepseek-v4.1-flash-free", "tokenrouter/deepseek/x"],
  );
});

test("modelChain: default chain when the plugin has no options, de-duplicated", () => {
  const chain = modelChain({ model: "opencode/deepseek-v4.1-flash-free" });
  assert.equal(`${chain[0].providerID}/${chain[0].id}`, "opencode/deepseek-v4.1-flash-free");
  assert.equal(`${chain[1].providerID}/${chain[1].id}`, "nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b");
  assert.equal(chain.length, DEFAULT_CHAIN.length);
  for (const ref of chain) assert.ok(DEFAULT_BASE_URLS[ref.providerID], ref.providerID);
});

/* ------------------------------------------------------------------------- */
/* Credentials                                                               */
/* ------------------------------------------------------------------------- */

test("credentialKey: api key, oauth token, expiry and missing entries", () => {
  const now = 1_000_000;
  assert.deepEqual(credentialKey({ type: "api", key: "k" }, now), { key: "k" });
  assert.deepEqual(credentialKey({ type: "oauth", access: "a", expires: now + 120_000 }, now), {
    key: "a",
  });
  assert.equal(credentialKey({ type: "oauth", access: "a", expires: now + 1 }, now).key, null);
  assert.match(credentialKey({ type: "oauth", access: "a", expires: now + 1 }, now).reason, /expired/);
  assert.equal(credentialKey(undefined, now).key, null);
  assert.match(credentialKey(undefined, now).reason, /no credential/);
});

/* ------------------------------------------------------------------------- */
/* Fallback decision                                                         */
/* ------------------------------------------------------------------------- */

test("isRetryable: every unusable status, and the non-retryable ones", () => {
  for (const status of [401, 403, 429, 502, 503, 529]) {
    assert.equal(UNUSABLE_STATUS.has(status), true);
    assert.equal(isRetryable({ status }), true, `status ${status}`);
  }
  for (const status of [400, 404, 500, 501]) {
    assert.equal(isRetryable({ status }), false, `status ${status}`);
  }
});

test("isRetryable: request-level 400/415/422 fall through only for image requests", () => {
  for (const status of [400, 415, 422]) {
    assert.equal(isRetryable({ status }, { hasImages: true }), true, `image ${status}`);
    assert.equal(isRetryable({ status }, true), true, `image bool ${status}`);
    assert.equal(isRetryable({ status }), false, `text ${status}`);
  }
  assert.equal(isRetryable({ status: 404 }, { hasImages: true }), false);
});

test("isRetryable: auth/rate-limit/overload types and transport failures", () => {
  assert.equal(isRetryable({ type: "provider.overloaded" }), true);
  assert.equal(isRetryable({ type: "AI.Error.Authentication" }), true);
  assert.equal(isRetryable({ type: "provider.rate_limit" }), true);
  assert.equal(isRetryable({ message: "too many requests" }), true);
  assert.equal(isRetryable({ message: "something else" }), false);
  assert.equal(isRetryable({ network: true }), true);
  assert.equal(isRetryable(null), false);
});

test("nextModel: keeps the order and stops at exhaustion or a final error", () => {
  const models = [{}, {}, {}];
  assert.equal(nextModel(models, 0, { status: 429 }), 1);
  assert.equal(nextModel(models, 1, { status: 503 }), 2);
  assert.equal(nextModel(models, 2, { status: 429 }), null);
  assert.equal(nextModel(models, 0, { status: 400 }), null);
  assert.equal(nextModel(models, 0, { status: 400 }, { hasImages: true }), 1);
});

/* ------------------------------------------------------------------------- */
/* runChain                                                                  */
/* ------------------------------------------------------------------------- */

function entry(provider, extra = {}) {
  return {
    provider,
    model: `${provider}-model`,
    baseURL: "http://127.0.0.1:1/v1",
    apiKey: "test-key",
    kind: "chat",
    ...extra,
  };
}

test("runChain: falls to the next provider on 429, skips one without a key", async () => {
  const models = [
    entry("a"),
    entry("b", { apiKey: null, reason: "no credential" }),
    entry("c"),
  ];
  const calls = [];
  const logs = [];
  const call = async (model) => {
    calls.push(model.provider);
    return model.provider === "a"
      ? { ok: false, status: 429 }
      : { ok: true, status: 200, text: "REPLY-TEXT" };
  };
  const result = await runChain(
    models,
    { system: "sys", prompt: "PROMPT-SECRET" },
    { log: (line) => logs.push(line), delayMs: 0, call },
  );
  assert.deepEqual(calls, ["a", "c"]);
  assert.equal(result.ok, true);
  assert.equal(result.text, "REPLY-TEXT");
  assert.ok(logs.some((line) => line.includes("skip") && line.includes("b") && line.includes("b-model")));
  assert.ok(
    logs.some((line) => line.includes("model failed") && line.includes("a-model") && line.includes("429")),
  );
  const all = logs.join("\n");
  assert.ok(!all.includes("test-key"));
  assert.ok(!all.includes("PROMPT-SECRET"));
  assert.ok(!all.includes("REPLY-TEXT"));
});

test("runChain: stops on a non-retryable status", async () => {
  const calls = [];
  const call = async (model) => {
    calls.push(model.provider);
    return { ok: false, status: 400 };
  };
  const result = await runChain([entry("a"), entry("b")], { prompt: "p" }, { delayMs: 0, call });
  assert.deepEqual(calls, ["a"]);
  assert.equal(result.ok, false);
});

test("runChain: image requests fall through on 400/415/422 to the next model", async () => {
  for (const status of [400, 415, 422]) {
    const calls = [];
    const call = async (model) => {
      calls.push(model.provider);
      return model.provider === "a"
        ? { ok: false, status }
        : { ok: true, status: 200, text: "vision ok" };
    };
    const result = await runChain(
      [entry("a"), entry("b")],
      { prompt: "what is on the photo?", images: [{ mimeType: "image/png", base64: "AA" }] },
      { delayMs: 0, call },
    );
    assert.equal(result.ok, true, `status ${status}`);
    assert.deepEqual(calls, ["a", "b"], `status ${status}`);
  }
});

test("runChain: exhaustion reports every failed provider", async () => {
  const call = async () => ({ ok: false, status: 503 });
  const result = await runChain([entry("a"), entry("b")], { prompt: "p" }, { delayMs: 0, call });
  assert.equal(result.ok, false);
  assert.match(result.error, /all providers failed/);
  assert.match(result.error, /a\/a-model: 503/);
  assert.match(result.error, /b\/b-model: 503/);
});

test("runChain: no key anywhere is a logged failure, not a throw", async () => {
  const logs = [];
  const result = await runChain(
    [entry("a", { apiKey: null, reason: "oauth token expired" })],
    { prompt: "p" },
    { log: (line) => logs.push(line), delayMs: 0 },
  );
  assert.equal(result.ok, false);
  assert.match(result.error, /no provider with a key/);
  assert.ok(logs[0].includes("oauth token expired"));
});

/* ------------------------------------------------------------------------- */
/* Request shape against a fake HTTP server                                  */
/* ------------------------------------------------------------------------- */

async function fakeServer(handler) {
  const requests = [];
  const server = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => {
      raw += chunk;
    });
    request.on("end", () => {
      const record = {
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: raw ? JSON.parse(raw) : null,
      };
      requests.push(record);
      handler(record, response);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    baseURL: `http://127.0.0.1:${port}/v1`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("callProvider: chat-completions request and response", async () => {
  const server = await fakeServer((request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ choices: [{ message: { content: "ahoj" } }] }));
  });
  try {
    const result = await callProvider(
      entry("tokenrouter", { baseURL: server.baseURL, model: "deepseek/x" }),
      { system: "system rules", prompt: "user text" },
    );
    assert.equal(result.ok, true);
    assert.equal(result.text, "ahoj");
    const [request] = server.requests;
    assert.equal(request.url, "/v1/chat/completions");
    assert.equal(request.headers.authorization, "Bearer test-key");
    assert.equal(request.body.model, "deepseek/x");
    assert.equal(request.body.stream, false);
    assert.deepEqual(request.body.messages, [
      { role: "system", content: "system rules" },
      { role: "user", content: "user text" },
    ]);
  } finally {
    await server.close();
  }
});

test("callProvider: responses request and output parsing", async () => {
  const server = await fakeServer((request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        output: [
          { type: "reasoning", summary: [] },
          { type: "message", content: [{ type: "output_text", text: "odpoved" }] },
        ],
      }),
    );
  });
  try {
    const result = await callProvider(
      entry("opencode", { baseURL: server.baseURL, model: "subq-savant-1.4-free", kind: "responses" }),
      { system: "system rules", prompt: "user text" },
    );
    assert.equal(result.ok, true);
    assert.equal(result.text, "odpoved");
    const [request] = server.requests;
    assert.equal(request.url, "/v1/responses");
    assert.equal(request.body.model, "subq-savant-1.4-free");
    assert.equal(request.body.instructions, "system rules");
    assert.equal(request.body.input, "user text");
  } finally {
    await server.close();
  }
});

test("callProvider: Gen Z system prompt reaches the provider with the chat prompt", async () => {
  const server = await fakeServer((request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ choices: [{ message: { content: "slay" } }] }));
  });
  try {
    const result = await callProvider(
      entry("tokenrouter", { baseURL: server.baseURL, model: "deepseek/x" }),
      { system: buildSystemPrompt(true), prompt: "ahoj, jak je?" },
    );
    assert.equal(result.ok, true);
    const [request] = server.requests;
    assert.equal(request.body.messages[0].role, "system");
    assert.match(request.body.messages[0].content, /Gen Z mode is ON/);
    assert.match(request.body.messages[0].content, /no cap/);
    assert.equal(request.body.messages[1].content, "ahoj, jak je?");
  } finally {
    await server.close();
  }
});

test("callProvider: an error body is never carried or echoed", async () => {
  const server = await fakeServer((request, response) => {
    response.writeHead(429, { "content-type": "application/json" });
    response.end(
      JSON.stringify({ error: { type: "rate_limit", message: "PROMPT-OR-KEY-LEAK" } }),
    );
  });
  try {
    const result = await callProvider(
      entry("opencode", { baseURL: server.baseURL }),
      { system: "s", prompt: "p" },
    );
    assert.equal(result.ok, false);
    assert.equal(result.status, 429);
    assert.equal(result.type, "rate_limit");
    assert.equal(result.message, "HTTP 429");
    assert.ok(!JSON.stringify(result).includes("PROMPT-OR-KEY-LEAK"));
  } finally {
    await server.close();
  }
});

/* ------------------------------------------------------------------------- */
/* loadModels / catalog                                                      */
/* ------------------------------------------------------------------------- */

test("decodeCatalog: gzip+base64 blob, and junk returns []", () => {
  const providers = [
    { info: { id: "opencode", settings: { baseURL: "https://opencode.example/v1" } }, models: [] },
  ];
  const encoded = JSON.stringify({ base: gzipSync(JSON.stringify(providers)).toString("base64") });
  assert.deepEqual(decodeCatalog(encoded), providers);
  assert.deepEqual(decodeCatalog("not json"), []);
  assert.deepEqual(decodeCatalog(JSON.stringify({ base: "!!!" })), []);
});

test("loadModels: config chain + credential store, missing key kept with a reason", () => {
  const dir = mkdtempSync(join(tmpdir(), "clip-pal-model-"));
  const config = join(dir, "opencode.jsonc");
  const auth = join(dir, "auth.json");
  writeFileSync(
    config,
    `{
      // primary
      "model": "opencode/subq-savant-1.4-free",
      "plugins": [
        { "package": "/x/subq-fallback", "options": { "chain": ["tokenrouter/deepseek/x"] } },
      ],
      "providers": { "tokenrouter": { "options": { "baseURL": "https://router.example/v1/" } } },
    }`,
  );
  writeFileSync(
    auth,
    JSON.stringify({
      opencode: { type: "api", key: "test-key" },
      tokenrouter: { type: "api", key: "test-key-2" },
    }),
  );
  const models = loadModels({
    env: { HOME: dir, OPENCODE_CONFIG: config, OPENCODE_AUTH: auth, OPENCODE_DB: join(dir, "none.db") },
  });
  assert.deepEqual(
    models.map((model) => `${model.provider}/${model.model}`),
    ["opencode/subq-savant-1.4-free", "tokenrouter/deepseek/x"],
  );
  assert.equal(models[0].baseURL, "https://opencode.ai/inference/openai/v1");
  assert.equal(models[0].apiKey, "test-key");
  assert.equal(models[0].kind, "chat");
  // The config override wins and its trailing slash is trimmed.
  assert.equal(models[1].baseURL, "https://router.example/v1");
});

/* ------------------------------------------------------------------------- */
/* Multimodal payload builder                                                */
/* ------------------------------------------------------------------------- */

test("buildRequest: text-only requests stay plain strings", () => {
  const chat = buildRequest(entry("a"), { system: "s", prompt: "hello" });
  assert.deepEqual(chat.messages, [
    { role: "system", content: "s" },
    { role: "user", content: "hello" },
  ]);
  const responses = buildRequest(entry("a", { kind: "responses" }), {
    system: "s",
    prompt: "hello",
  });
  assert.equal(responses.input, "hello");
  assert.equal(responses.instructions, "s");
});

test("buildRequest: image request uses OpenAI-compatible content parts", () => {
  const images = [{ mimeType: "image/png", base64: "AAAA" }];
  const chat = buildRequest(entry("tokenrouter"), {
    system: "s",
    prompt: "co je na fotce?",
    images,
  });
  assert.deepEqual(chat.messages[1].content, [
    { type: "text", text: "co je na fotce?" },
    { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
  ]);
  assert.deepEqual(buildChatContent("x"), "x");

  const responses = buildRequest(entry("opencode", { kind: "responses" }), {
    system: "s",
    prompt: "co je na fotce?",
    images,
  });
  assert.deepEqual(responses.input, [
    {
      role: "user",
      content: [
        { type: "input_text", text: "co je na fotce?" },
        { type: "input_image", image_url: "data:image/png;base64,AAAA" },
      ],
    },
  ]);
  assert.equal(buildResponsesContent("x").length, 1);
});

test("callProvider: vision parts reach the provider and the key never leaks", async () => {
  const server = await fakeServer((request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ choices: [{ message: { content: "vidim kocku" } }] }));
  });
  try {
    const result = await callProvider(entry("tokenrouter", { baseURL: server.baseURL }), {
      system: "s",
      prompt: "popis fotku",
      images: [{ mimeType: "image/jpeg", base64: "BBBB" }],
    });
    assert.equal(result.ok, true);
    assert.equal(result.text, "vidim kocku");
    const content = server.requests[0].body.messages[1].content;
    assert.equal(content[0].type, "text");
    assert.equal(content[1].image_url.url, "data:image/jpeg;base64,BBBB");
  } finally {
    await server.close();
  }
});

test("modelSupportsVision: catalog capabilities and unknown metadata", () => {
  assert.equal(modelSupportsVision({ capabilities: { input: ["text", "image"] } }), true);
  assert.equal(modelSupportsVision({ capabilities: { input: ["text"] } }), false);
  assert.equal(modelSupportsVision({ modalities: { input: ["text", "image"] } }), true);
  assert.equal(modelSupportsVision({ attachment: true }), true);
  assert.equal(modelSupportsVision({ attachment: false }), false);
  assert.equal(modelSupportsVision(null), null);
  assert.equal(modelSupportsVision({ name: "unknown" }), null);
  const models = [
    entry("vision", { vision: true }),
    entry("text", { vision: false }),
    entry("unknown", { vision: null }),
  ];
  assert.deepEqual(
    visionCapableModels(models).map((model) => model.provider),
    ["vision", "unknown"],
  );
});

test("loadModels: reads v9 catalog vision flags and keeps CLIP_PAL_VISION_MODEL out of the text chain", () => {
  const dir = mkdtempSync(join(tmpdir(), "clip-pal-model-"));
  const config = join(dir, "opencode.jsonc");
  const auth = join(dir, "auth.json");
  const db = join(dir, "opencode.db");
  writeFileSync(
    config,
    JSON.stringify({
      model: "tokenrouter/deepseek/text",
      plugins: [
        {
          package: "/x/subq-fallback",
          options: { chain: ["tokenrouter/deepseek/vision", "opencode/subq-vision"] },
        },
      ],
    }),
  );
  writeFileSync(
    auth,
    JSON.stringify({
      tokenrouter: { type: "api", key: "test-key" },
      opencode: { type: "api", key: "test-key-2" },
    }),
  );
  const providers = [
    {
      info: { id: "tokenrouter" },
      models: [
        { id: "deepseek/text", capabilities: { input: ["text"] } },
        { id: "deepseek/vision", capabilities: { input: ["text", "image"] } },
      ],
    },
    {
      info: { id: "opencode" },
      models: [
        {
          id: "subq-vision",
          package: "@opencode/ai/providers/openai-compatible/responses",
          capabilities: { input: ["text", "image", "pdf"] },
        },
      ],
    },
  ];
  const encoded = JSON.stringify({
    base: gzipSync(JSON.stringify(providers)).toString("base64"),
  });
  const script = [
    "import sqlite3, sys",
    "c = sqlite3.connect(sys.argv[1])",
    'c.execute("CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT)")',
    'c.execute("INSERT INTO kv VALUES (?, ?)", ("models-dev:v9:catalog", sys.argv[2]))',
    "c.commit()",
  ].join("\n");
  const built = spawnSync("python3", ["-c", script, db, encoded], { encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr);

  const env = {
    HOME: dir,
    OPENCODE_CONFIG: config,
    OPENCODE_AUTH: auth,
    OPENCODE_DB: db,
    CLIP_PAL_VISION_MODEL: "opencode/subq-vision",
  };
  const { models, visionModels } = loadModelChains({ env });
  // Text requests keep the normal chain, with the normal primary first and
  // without the vision override promoted.
  assert.deepEqual(
    models.map((model) => `${model.provider}/${model.model}`),
    ["tokenrouter/deepseek/text", "tokenrouter/deepseek/vision", "opencode/subq-vision"],
  );
  assert.deepEqual(
    models.map((model) => model.vision),
    [false, true, true],
  );
  // Image requests try the override first, then the vision-capable rest.
  assert.deepEqual(
    visionModels.map((model) => `${model.provider}/${model.model}`),
    ["opencode/subq-vision", "tokenrouter/deepseek/vision"],
  );
  assert.deepEqual(
    visionModels.map((model) => model.vision),
    [true, true],
  );
  assert.equal(visionModels[0].kind, "responses");
  // An explicit override is tried first even when the catalog marks it
  // text-only, and the rest of the vision chain still filters text-only models.
  const forced = loadModelChains({
    env: { ...env, CLIP_PAL_VISION_MODEL: "tokenrouter/deepseek/text" },
  });
  assert.deepEqual(
    forced.visionModels.map((model) => `${model.provider}/${model.model}`),
    ["tokenrouter/deepseek/text", "tokenrouter/deepseek/vision", "opencode/subq-vision"],
  );
  assert.deepEqual(
    loadModels({ env }).map((model) => `${model.provider}/${model.model}`),
    models.map((model) => `${model.provider}/${model.model}`),
  );
  assert.deepEqual(
    loadVisionModels({ env }).map((model) => `${model.provider}/${model.model}`),
    visionModels.map((model) => `${model.provider}/${model.model}`),
  );
  // Without the override the vision chain is only the vision-capable models.
  const plain = loadModelChains({ env: { ...env, CLIP_PAL_VISION_MODEL: "" } });
  assert.deepEqual(
    plain.visionModels.map((model) => `${model.provider}/${model.model}`),
    ["tokenrouter/deepseek/vision", "opencode/subq-vision"],
  );
  assert.ok(!plain.visionModels.some((model) => model.vision === false));
});

test("loadModels: a provider without a credential is skipped later, not silently dropped", () => {
  const dir = mkdtempSync(join(tmpdir(), "clip-pal-model-"));
  const config = join(dir, "opencode.jsonc");
  const auth = join(dir, "auth.json");
  writeFileSync(
    config,
    JSON.stringify({
      model: "orcarouter/z-ai/glm-5.3-flash-free",
      plugins: [{ package: "/x/subq-fallback", options: { chain: ["tokenrouter/deepseek/x"] } }],
    }),
  );
  writeFileSync(auth, JSON.stringify({}));
  const models = loadModels({
    env: { HOME: dir, OPENCODE_CONFIG: config, OPENCODE_AUTH: auth, OPENCODE_DB: join(dir, "none.db") },
  });
  assert.equal(models.length, 2);
  assert.equal(models[0].provider, "orcarouter");
  assert.equal(models[0].apiKey, null);
  assert.match(models[0].reason, /no credential/);
  assert.equal(models[0].baseURL, "https://api.orcarouter.ai/v1");
  assert.equal(models[1].provider, "tokenrouter");
});
