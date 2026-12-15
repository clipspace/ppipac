#!/usr/bin/env node
// Send a question or an important note from a local agent into ppipac.
//
// The server stores it as a DM from clip pal and pushes it like any other
// message, so it reaches the inbox and the phone together. AGENT_TOKEN and the
// port are read from deploy/.env unless they are already in the environment.
//
//   node scripts/agent-notify.mjs "Otázka: …"
//   node scripts/agent-notify.mjs --user jachymsolta --key deploy-1 "…"

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

/** Minimal KEY=VALUE reader; comments and blank lines are ignored. */
function readEnvFile(path) {
  let raw;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return {};
  }
  const values = {};
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    const quoted =
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"));
    if (quoted) value = value.slice(1, -1);
    values[key] = value;
  }
  return values;
}

function usage() {
  console.error(
    [
      "usage: node scripts/agent-notify.mjs [--user NAME] [--key KEY] [--url URL] TEXT",
      "",
      "  --user NAME  target account (default: the only human account)",
      "  --key KEY    idempotency key; a retry with the same key is a no-op",
      "  --url URL    server base URL (default: http://127.0.0.1:$PORT)",
    ].join("\n"),
  );
}

function fail(message, code = 1) {
  console.error(`agent-notify: ${message}`);
  process.exit(code);
}

const fileEnv = readEnvFile(join(repoRoot, "deploy", ".env"));
const args = process.argv.slice(2);
const payload = {};
const words = [];
let baseUrl = process.env.PPIPAC_URL || "";

function nextValue(flag, index) {
  const value = args[index];
  if (value === undefined || value.startsWith("--")) {
    usage();
    fail(`${flag} needs a value`, 2);
  }
  return value;
}

for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === "--help" || arg === "-h") {
    usage();
    process.exit(0);
  } else if (arg === "--user") {
    payload.user = nextValue(arg, (i += 1));
  } else if (arg === "--key" || arg === "--idempotency-key") {
    payload.idempotency_key = nextValue(arg, (i += 1));
  } else if (arg === "--url") {
    baseUrl = nextValue(arg, (i += 1));
  } else {
    words.push(arg);
  }
}

payload.text = words.join(" ").trim();
if (!payload.text) {
  usage();
  fail("missing text", 2);
}

const token = process.env.AGENT_TOKEN || fileEnv.AGENT_TOKEN;
if (!token) {
  fail("AGENT_TOKEN is missing (set it in deploy/.env or the environment)", 2);
}
if (!baseUrl) {
  const port = process.env.PPIPAC_PORT || fileEnv.PORT || "18090";
  baseUrl = `http://127.0.0.1:${port}`;
}
baseUrl = baseUrl.replace(/\/+$/, "");

let response;
try {
  response = await fetch(`${baseUrl}/internal/agent/notify`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-agent-token": token,
    },
    body: JSON.stringify(payload),
  });
} catch (error) {
  fail(`cannot reach ${baseUrl}: ${error.message}`);
}

let body = {};
try {
  body = await response.json();
} catch {
  // A non-JSON body is reported through the status below.
}
if (!response.ok) {
  const detail = body?.error
    ? `${body.error.code}: ${body.error.message}`
    : response.statusText;
  fail(`${response.status} ${detail}`);
}
if (!body.chat_id) {
  fail("the server returned no chat id");
}
// The chat id is the useful line for an agent log: it identifies the DM the
// message landed in without echoing the question back.
console.log(body.chat_id);
if (body.delivered === false) {
  console.error("agent-notify: vault locked; message queued and push sent");
}
