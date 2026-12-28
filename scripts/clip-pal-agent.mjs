#!/usr/bin/env node
// clip pal's reply loop: watch the assistant's plaintext inbox, answer each new
// DM message with the model chain, and post the answer back as clip pal.
//
// Why the plumbing looks like this:
// - Storage: messages.db is polled read-only (SQLite `mode=ro`, WAL-safe).
//   Node 20 has no SQLite driver and the repo's only one, expo-sqlite, is a
//   native mobile module, so the query runs through python3's stdlib sqlite3,
//   which scripts/licenses.py already relies on. Nothing here ever writes the
//   database; replies go through the server's agent-notify endpoint.
// - Model: scripts/lib/clip-pal-model.mjs reads opencode's own provider
//   config and credential store at runtime and calls the provider APIs
//   directly, with the same primary model and fallback chain as the
//   subq-fallback plugin. No opencode session is started, so no session
//   scaffolding can leak into the chat; keys stay in memory and are never
//   logged or posted.
// - One instance: flock(1) in deploy/run.sh (node has no flock binding).
//
// Usage:
//   node scripts/clip-pal-agent.mjs            # poll forever
//   node scripts/clip-pal-agent.mjs --once     # one batch, then exit
//   node scripts/clip-pal-agent.mjs --dry-run --once --db /tmp/fake.db
//
// --dry-run queries the database and prints what it would answer, but starts
// no model call, posts nothing and never advances the cursor.
//
// Coder mode: a DM classified as an explicit change request (see
// scripts/lib/clip-pal-coder.mjs#classifyMessage) runs
// scripts/clip-pal-coder.mjs: the request, the recent conversation and its
// images go into a durable queue (.run/clip-pal-jobs.json) and Claude Code works
// through it in its own worktree (CLIP_PAL_CODER_ROOT, branch claude/clip-pal)
// next to this loop, so chat replies keep coming. Jobs commit locally only;
// somebody reviews, merges and deploys them. CLIP_PAL_CODER=0 disables it and
// CLIP_PAL_CODER_TIMEOUT_MS limits one job (default 3 h).
//
// Admin research-agent mode: trusted accounts (same allowlist as coder mode,
// scripts/lib/clip-pal-coder.mjs#canUseCoder) can DM explicit commands such as
// "zapni research agenty", "vypni research agenty" or "stav research agentů"
// (see scripts/lib/clip-pal-research.mjs). The worker pauses/resumes the
// repo's research/security-watch OpenCode automation(s) via `opencode api`
// and records the audit state in .run/clip-pal-research.json. Unknown/other
// accounts get a plain denial; ordinary chat and coder routing are unchanged.

import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  loadModelChains,
  runChain,
  sqliteQuery,
  visionCapableModels,
} from "./lib/clip-pal-model.mjs";
import {
  CONTEXT_SQL,
  INCOMING_SQL,
  MAX_VISION_IMAGE_BYTES,
  MAX_VISION_IMAGES,
  mediaFilePath,
  parseImageHeader,
  parseMessageRow,
} from "./lib/clip-pal-media.mjs";
import {
  ackText,
  buildClaudePrompt,
  canUseCoder,
  routeMessage,
} from "./lib/clip-pal-coder.mjs";
import {
  formatResearchReply,
  parseResearchAdminCommand,
} from "./lib/clip-pal-research.mjs";
import {
  buildPrompt,
  buildSystemPrompt,
  GEN_Z_PREFERENCE_KEY,
  genZEnabledFromRows,
} from "./lib/clip-pal-prompt.mjs";
import {
  postTypingIndicator,
  withTypingIndicator,
} from "./lib/clip-pal-typing.mjs";
import {
  createCoderQueue,
  runCoderJob,
  runOpencodeProcess,
} from "./clip-pal-coder.mjs";
import {
  applyResearchAdminCommand,
  researchConfig,
} from "./clip-pal-research.mjs";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

/* ------------------------------------------------------------------------- */
/* Arguments and defaults                                                    */
/* ------------------------------------------------------------------------- */

function parseArgs(argv) {
  const options = {
    once: false,
    dryRun: false,
    intervalMs: 5000,
    db: join(repoRoot, "data/users/clippal/messages.db"),
    serverDb: join(repoRoot, "data/server.db"),
    cursor: join(repoRoot, ".run/clip-pal-agent.json"),
    researchState:
      process.env.CLIP_PAL_RESEARCH_STATE ||
      join(repoRoot, ".run/clip-pal-research.json"),
    context: 20,
    max: 3,
    timeoutMs: 180_000,
    coderTimeoutMs:
      Number(process.env.CLIP_PAL_CODER_TIMEOUT_MS) > 0
        ? Number(process.env.CLIP_PAL_CODER_TIMEOUT_MS)
        : 3 * 60 * 60 * 1000,
    coderQueue: join(repoRoot, ".run/clip-pal-jobs.json"),
    coderRoot:
      process.env.CLIP_PAL_CODER_ROOT || join(homedir(), "ai_slop/ppipac-klip"),
    claudeBin:
      process.env.CLIP_PAL_CLAUDE_BIN || join(homedir(), ".local/bin/claude"),
    coderImages: join(homedir(), ".cache/clip-pal-jobs"),
  };
  const numeric = {
    "--interval": (value) => (options.intervalMs = value),
    "--context": (value) => (options.context = value),
    "--max": (value) => (options.max = value),
    "--timeout": (value) => (options.timeoutMs = value),
    "--coder-timeout": (value) => (options.coderTimeoutMs = value),
  };
  const paths = {
    "--db": "db",
    "--server-db": "serverDb",
    "--cursor": "cursor",
    "--research-state": "researchState",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--once") options.once = true;
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (numeric[arg] || paths[arg]) {
      const value = argv[(i += 1)];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      if (numeric[arg]) numeric[arg](Number(value));
      else options[paths[arg]] = value;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  if (!Number.isFinite(options.intervalMs) || options.intervalMs < 500) {
    throw new Error("--interval must be at least 500 ms");
  }
  if (!Number.isInteger(options.context) || options.context < 2) {
    throw new Error("--context must be at least 2");
  }
  if (!Number.isInteger(options.max) || options.max < 1) {
    throw new Error("--max must be at least 1");
  }
  if (!Number.isFinite(options.coderTimeoutMs) || options.coderTimeoutMs < 5000) {
    throw new Error("--coder-timeout must be at least 5000 ms");
  }
  return options;
}

/* ------------------------------------------------------------------------- */
/* Small helpers                                                             */
/* ------------------------------------------------------------------------- */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function log(line) {
  process.stdout.write(`${new Date().toISOString()} ${line}\n`);
}

function clip(text, limit) {
  const value = String(text ?? "");
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

/** Strip ANSI colours a headless run may still emit. */
function plain(text) {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "");
}

function readCursor(path) {
  const empty = { rowid: 0, failed: {} };
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return {
      rowid: Number.isInteger(parsed.rowid) && parsed.rowid >= 0 ? parsed.rowid : 0,
      failed:
        parsed.failed && typeof parsed.failed === "object" && !Array.isArray(parsed.failed)
          ? parsed.failed
          : {},
    };
  } catch {
    return empty;
  }
}

function saveCursor(path, cursor) {
  // Keep the retry map from growing forever; the cursor is the real state.
  const entries = Object.entries(cursor.failed).slice(-50);
  const payload = JSON.stringify(
    { rowid: cursor.rowid, failed: Object.fromEntries(entries) },
    null,
    2,
  );
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${payload}\n`);
  renameSync(tmp, path);
}

/* ------------------------------------------------------------------------- */
/* System prompt                                                             */
/* ------------------------------------------------------------------------- */

// AGENT_SYSTEM, GEN_Z_STYLE, buildSystemPrompt and buildPrompt live in
// scripts/lib/clip-pal-prompt.mjs so they are testable without starting the loop.

/* ------------------------------------------------------------------------- */
/* Prompt and reply                                                          */
/* ------------------------------------------------------------------------- */

const GEN_Z_SQL = `
  SELECT p.value AS value
  FROM user_preferences p JOIN users u ON u.id = p.user_id
  WHERE u.username = ? AND p.key = ?
  LIMIT 1`;

/**
 * Read the recipient's Gen Z mode fresh for every message, so toggling it in
 * Settings changes the next reply without restarting the worker. Missing row,
 * unknown user or a locked/absent db means off.
 */
function genZForUser(options, target) {
  if (!target) return false;
  try {
    const rows = sqliteQuery(options.serverDb, GEN_Z_SQL, [
      target,
      GEN_Z_PREFERENCE_KEY,
    ]);
    return genZEnabledFromRows(rows);
  } catch (error) {
    log(`gen z preference lookup failed, using normal tone: ${error.message}`);
    return false;
  }
}

/** Trim a model answer into something the notify endpoint will accept. */
function cleanReply(text) {
  const value = plain(text)
    .replace(/^assistant:\s*/i, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return value.length > 4000 ? `${value.slice(0, 3999)}…` : value;
}

/* ------------------------------------------------------------------------- */
/* One incoming message                                                      */
/* ------------------------------------------------------------------------- */

let cachedFileEnv = null;

/** Read AGENT_TOKEN / PORT from deploy/.env when the service didn't export them. */
function agentFileEnv() {
  if (cachedFileEnv) return cachedFileEnv;
  const values = {};
  try {
    const raw = readFileSync(join(repoRoot, "deploy/.env"), "utf8");
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      let value = trimmed.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      values[trimmed.slice(0, eq).trim()] = value;
    }
  } catch {
    // Missing .env is fine when the environment already carries the token.
  }
  cachedFileEnv = values;
  return values;
}

function typingTarget() {
  const fileEnv = agentFileEnv();
  const token = process.env.AGENT_TOKEN || fileEnv.AGENT_TOKEN;
  const baseUrl =
    process.env.PPIPAC_SERVER ||
    process.env.PPIPAC_URL ||
    `http://127.0.0.1:${process.env.PPIPAC_PORT || process.env.PORT || fileEnv.PORT || "18090"}`;
  return { token, baseUrl: String(baseUrl).replace(/\/+$/, "") };
}

/**
 * Best-effort typing indicator around reply generation. Never throws, never
 * blocks replies for long, and silently ignores 404/network errors from older
 * servers that don't have the endpoint yet.
 */
async function postTyping(isTyping, target) {
  try {
    const { token, baseUrl } = typingTarget();
    await postTypingIndicator({ baseUrl, token, target, isTyping });
  } catch {
    // Typing is cosmetic: an older server or network hiccup must not matter.
  }
}

/** Post one message into the DM as clip pal via agent-notify. */
function postReply(options, target, key, reply) {
  const args = [join(repoRoot, "scripts/agent-notify.mjs"), "--key", key];
  if (target) args.push("--user", target);
  args.push(reply);
  const posted = spawnSync(process.execPath, args, {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 30_000,
    env: {
      ...process.env,
      PPIPAC_PORT: process.env.PPIPAC_PORT || process.env.PORT || "",
    },
  });
  if (posted.status !== 0) {
    log(
      `notify failed for ${key}: ` +
        `${(posted.stderr || posted.stdout || "").trim() || `exit ${posted.status}`}`,
    );
    return false;
  }
  log(`${key} posted as ${target || "default"} in ${posted.stdout.trim()}`);
  return true;
}

/**
 * Resolve one message's attachments against the vault's plain media directory.
 * Images within the per-message cap are read and checked by header; anything
 * missing, corrupt, too large or over the cap stays metadata-only and gets an
 * honest note in the prompt instead of an invented description.
 */
function resolveAttachments(dbPath, message, { maxImageBytes = MAX_VISION_IMAGE_BYTES } = {}) {
  let imageCount = 0;
  return (message.attachments || []).map((attachment) => {
    const resolved = { ...attachment, sentToModel: false };
    if (attachment.kind !== "image") return resolved;
    imageCount += 1;
    if (imageCount > MAX_VISION_IMAGES) {
      resolved.status = "skipped";
      return resolved;
    }
    const path = mediaFilePath(dbPath, attachment.mediaId);
    if (!path || !existsSync(path)) {
      resolved.status = "missing";
      return resolved;
    }
    try {
      const stat = statSync(path);
      if (!stat.isFile()) {
        resolved.status = "missing";
        return resolved;
      }
      if (stat.size > maxImageBytes) {
        resolved.status = "too_large";
        resolved.limit = maxImageBytes;
        resolved.sizeBytes = attachment.sizeBytes ?? stat.size;
        return resolved;
      }
      const bytes = readFileSync(path);
      const header = parseImageHeader(bytes);
      if (!header) {
        resolved.status = "corrupt";
        return resolved;
      }
      resolved.status = "ok";
      resolved.sentToModel = true;
      resolved.bytes = bytes;
      resolved.sizeBytes = stat.size;
      resolved.mimeType = header.mime;
      resolved.width = header.width;
      resolved.height = header.height;
    } catch {
      resolved.status = "missing";
    }
    return resolved;
  });
}

/** Turn resolved image attachments into the data the model request carries. */
function visionPayload(attachments) {
  return attachments
    .filter((attachment) => attachment.kind === "image" && attachment.sentToModel)
    .map((attachment) => ({
      mimeType: attachment.mimeType,
      base64: attachment.bytes.toString("base64"),
      width: attachment.width,
      height: attachment.height,
    }));
}

async function handleResearchAdminCommand(
  options,
  message,
  target,
  { genZ, command },
) {
  const allowed = canUseCoder(target);
  if (options.dryRun) {
    log(
      `dry-run: would handle admin research command ${command.action} ` +
        `(${command.target}) from ${target || "unknown target"} ` +
        `(${allowed ? "allowed" : "denied"})`,
    );
    return true;
  }
  let result;
  if (!allowed) {
    result = { kind: "denied" };
  } else {
    try {
      const config = researchConfig(options, process.env);
      result = applyResearchAdminCommand({
        command,
        username: target || "",
        actor: target || "unknown",
        statePath: config.statePath,
        repoRoot,
        automationIds: config.automationIds,
        opencodeBin: config.opencodeBin,
        log,
      });
    } catch (error) {
      log(`research admin command failed for ${message.id}: ${error.message}`);
      result = { kind: "error", message: error.message };
    }
  }
  const reply = cleanReply(formatResearchReply(result, { genZ }));
  return postReply(options, target, `ppipac:reply:${message.id}`, reply);
}

const JOB_CONTEXT = 40;
const JOB_IMAGES = 12;

/** Recent conversation for a job, with its images copied to readable files. */
function jobContext(options, message) {
  const dir = join(options.coderImages, message.id);
  const rows = sqliteQuery(options.db, CONTEXT_SQL, [message.chat_id, JOB_CONTEXT]);
  let left = JOB_IMAGES;
  // Newest first, so the image cap keeps the latest screenshots.
  const context = rows.map(parseMessageRow).map((row) => {
    const imagePaths = [];
    for (const attachment of row.attachments) {
      if (attachment.kind !== "image" || left <= 0) continue;
      const source = mediaFilePath(options.db, attachment.mediaId);
      if (!source || !existsSync(source)) continue;
      const header = parseImageHeader(readFileSync(source));
      if (!header) continue;
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const path = join(dir, `${attachment.mediaId}.${header.format}`);
      copyFileSync(source, path);
      imagePaths.push(path);
      left -= 1;
    }
    return {
      direction: row.direction,
      sender_name: row.sender_name,
      text: row.text,
      imagePaths,
    };
  });
  return { dir, context: context.reverse() };
}

/** The background queue that hands chat requests to Claude Code. */
function coderQueueFor(options) {
  return createCoderQueue({
    path: options.coderQueue,
    log,
    onLimited: (job) =>
      postReply(
        options,
        job.target,
        `ppipac:coder-limit:${job.message.id}`,
        "Claudovi došla kvóta. Úkol zůstává ve frontě a sám bude pokračovat, až se obnoví.",
      ),
    run: async (job, settle) => {
      const outcome = await runCoderJob({
        message: job.message,
        repoRoot: options.coderRoot,
        options: { ...options, genZ: job.genZ },
        log,
        ack: false,
        claude: { bin: options.claudeBin, context: job.context, addDir: job.dir },
        runner: (args) =>
          runOpencodeProcess({
            ...args,
            spawnImpl: (...spawnArgs) => (options.coderChild = spawn(...spawnArgs)),
          }),
        post: (text, key) => postReply(options, job.target, key, text),
        onJobDone: settle,
      });
      options.coderChild = null;
      if (outcome === true) rmSync(job.dir, { recursive: true, force: true });
      return outcome;
    },
  });
}

async function handleMessage(options, message, target) {
  const genZ = genZForUser(options, target);
  const adminCommand = parseResearchAdminCommand(message.text);
  if (adminCommand) {
    return await handleResearchAdminCommand(options, message, target, {
      genZ,
      command: adminCommand,
    });
  }
  // Everyone gets chat replies; only trusted accounts may start agent jobs.
  const coderEnabled = options.coderEnabled && canUseCoder(target);
  // A media message whose caption is a clear coding task still goes to the
  // coder worker (it sees the text caption, never the pixels); media-only and
  // ordinary chat captions stay on the chat model. Route before resolving
  // image bytes so coder jobs don't hold media buffers during opencode runs.
  const route = routeMessage(message, { coderEnabled });
  if (route === "coder") {
    if (options.dryRun) {
      log(
        `dry-run: would code rowid ${message.rowid} (${message.id}) ` +
          `for ${target || "unknown target"} in ${message.room}` +
          ` (gen z ${genZ ? "on" : "off"})`,
      );
      log(
        `dry-run coder prompt:\n${buildClaudePrompt(message.text, {
          sender: message.sender_name || "user",
          genZ,
        })}`,
      );
      return true;
    }
    const { dir, context: jobLines } = jobContext(options, message);
    const position = options.queue.add({
      message: {
        id: message.id,
        rowid: message.rowid,
        text: message.text,
        sender_name: message.sender_name,
      },
      target,
      genZ,
      context: jobLines,
      dir,
    });
    log(`coder rowid ${message.rowid} (${message.id}): queued at ${position}`);
    postReply(
      options,
      target,
      `ppipac:coder-ack:${message.id}`,
      ackText(message.text, { genZ }) +
        (position > 1 ? `\nVe frontě před tím: ${position - 1}.` : ""),
    );
    void options.queue.pump();
    return true;
  }

  const attachments = resolveAttachments(options.db, message);
  const context = sqliteQuery(options.db, CONTEXT_SQL, [
    message.chat_id,
    options.context,
  ])
    .reverse()
    .map(parseMessageRow);
  const current = { ...message, attachments };
  const images = visionPayload(attachments);
  const visionModels = options.visionModels || visionCapableModels(options.models);
  const visionEnabled = process.env.CLIP_PAL_VISION !== "0";
  const canTryVision =
    !options.dryRun && visionEnabled && images.length > 0 && visionModels.length > 0;
  const prompt = buildPrompt(
    context,
    current,
    message.sender_name || "user",
    { genZ, canSeeImages: false, coderEnabled },
  );

  if (options.dryRun) {
    log(
      `dry-run: would answer rowid ${message.rowid} (${message.id}) ` +
        `for ${target || "unknown target"} in ${message.room}` +
        ` (gen z ${genZ ? "on" : "off"})`,
    );
    log(`dry-run prompt:\n${prompt}`);
    return true;
  }

  return await withTypingIndicator(
    (isTyping) => postTyping(isTyping, target),
    async () => {
      const system = buildSystemPrompt(genZ, {
        coderEnabled,
        jobs: options.queue?.status(),
      });
      let answer = { ok: false, error: "not attempted" };
      if (canTryVision) {
        const visionPrompt = buildPrompt(
          context,
          current,
          message.sender_name || "user",
          {
            genZ,
            canSeeImages: true,
            coderEnabled,
          },
        );
        answer = await runChain(
          visionModels,
          { system, prompt: visionPrompt, images },
          { log, timeoutMs: options.timeoutMs },
        );
        if (!answer.ok) {
          log(
            `vision request failed for ${message.id}, falling back to text: ${answer.error}`,
          );
        }
      }
      if (!answer.ok) {
        // Text-only request: same honest prompt with metadata + "can't see"
        // wording, no image parts and no base64 overhead.
        answer = await runChain(
          options.models,
          { system, prompt },
          { log, timeoutMs: options.timeoutMs },
        );
      }
      if (!answer.ok) {
        log(`model failed for ${message.id}: ${answer.error}`);
        return false;
      }
      const reply = cleanReply(answer.text);
      if (!reply) {
        log(`model returned an empty answer for ${message.id}`);
        return false;
      }

      const posted = postReply(options, target, `ppipac:reply:${message.id}`, reply);
      if (!posted) return false;
      log(`replied rowid ${message.rowid} (${message.id}) in chat`);
      return true;
    },
  );
}

/* ------------------------------------------------------------------------- */
/* Batch and loop                                                            */
/* ------------------------------------------------------------------------- */

const USERS_SQL = "SELECT id, username FROM users";

const MAX_ATTEMPTS = 3;

/**
 * Map the DM room's non-assistant participant to a username.
 *
 * agent-notify needs an explicit user when the instance has more than one
 * human account. The users table in server.db is plaintext (only message
 * content lives in vaults), so this needs no unlock.
 */
function targetFor(room, users, assistantId) {
  const result = /^ppipac:dm:([0-9a-f-]+):([0-9a-f-]+)$/.exec(room || "");
  if (!result) return null;
  const other = result.slice(1).find((id) => id !== assistantId);
  return users.get(other) || null;
}

async function processBatch(options, cursor) {
  const messages = sqliteQuery(options.db, INCOMING_SQL, [
    cursor.rowid,
    options.max,
  ])
    .map(parseMessageRow)
    .filter(Boolean);
  if (messages.length === 0) return 0;

  let users = new Map();
  let assistantId = null;
  try {
    for (const row of sqliteQuery(options.serverDb, USERS_SQL)) {
      users.set(row.id, row.username);
      if (row.username === "clippal") assistantId = row.id;
    }
  } catch (error) {
    log(`users lookup failed, replies go to the default target: ${error.message}`);
    users = new Map();
  }

  let handled = 0;
  for (const message of messages) {
    const target = targetFor(message.room, users, assistantId);
    const ok = await handleMessage(options, message, target);
    if (!ok) {
      const attempts = (cursor.failed[message.id] || 0) + 1;
      if (attempts >= MAX_ATTEMPTS) {
        log(`giving up on ${message.id} after ${attempts} attempts`);
        delete cursor.failed[message.id];
        cursor.rowid = message.rowid;
        if (!options.dryRun) saveCursor(options.cursor, cursor);
        handled += 1;
        continue;
      }
      cursor.failed[message.id] = attempts;
      if (!options.dryRun) saveCursor(options.cursor, cursor);
      // A model outage should not burn the rest of the queue.
      break;
    }
    delete cursor.failed[message.id];
    cursor.rowid = message.rowid;
    if (!options.dryRun) saveCursor(options.cursor, cursor);
    handled += 1;
  }
  return handled;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(
      "usage: node scripts/clip-pal-agent.mjs [--once] [--dry-run]\n" +
        "       [--interval MS] [--db PATH] [--server-db PATH] [--cursor PATH]\n" +
        "       [--research-state PATH]\n" +
        "       [--context N] [--max N] [--timeout MS] [--coder-timeout MS]\n" +
        "  CLIP_PAL_CODER=0 disables coder mode (all messages go to the chat model).\n" +
        "  CLIP_PAL_VISION=0 disables image vision (metadata-only honest fallback).\n" +
        "  CLIP_PAL_VISION_MODEL=provider/model puts one model first for image requests.\n" +
        "  Trusted accounts (same allowlist as coder mode) can DM:\n" +
        "  zapni/vypni research agenty, stav research agentů; state is in\n" +
        "  .run/clip-pal-research.json.\n" +
        "  CLIP_PAL_RESEARCH_AUTOMATION_IDS pins OpenCode automation ids.\n",
    );
    return;
  }
  if (!existsSync(options.db)) {
    throw new Error(`messages database not found: ${options.db}`);
  }
  const cursor = readCursor(options.cursor);
  options.coderEnabled = process.env.CLIP_PAL_CODER !== "0";
  // --dry-run never calls a model, so it never touches the provider config.
  if (options.dryRun) {
    options.models = [];
    options.visionModels = [];
  } else {
    const chains = loadModelChains();
    options.models = chains.models;
    options.visionModels = chains.visionModels;
  }
  log(
    `clip pal agent starting (${options.dryRun ? "dry-run" : "live"}, ` +
      `cursor rowid ${cursor.rowid}, coder ${options.coderEnabled ? "on" : "off"})`,
  );
  if (!options.dryRun) {
    log(
      `model chain: ${options.models
        .map((entry) => `${entry.provider}/${entry.model}`)
        .join(" -> ")}`,
    );
    const visionFirst = options.visionModels?.[0];
    if (
      visionFirst &&
      `${visionFirst.provider}/${visionFirst.model}` !==
        `${options.models[0]?.provider}/${options.models[0]?.model}`
    ) {
      log(`vision model: ${visionFirst.provider}/${visionFirst.model}`);
    }
  }

  if (!options.dryRun && options.coderEnabled) {
    options.queue = coderQueueFor(options);
    // Jobs a restart interrupted continue in the same Claude session.
    void options.queue.pump();
  }

  let stopping = false;
  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.on(signal, () => {
      stopping = true;
      if (options.coderChild?.pid) {
        log(`${signal}: interrupting the running job, it continues after the next start`);
        try {
          process.kill(-options.coderChild.pid, "SIGTERM");
        } catch {
          // already gone
        }
        process.exit(0);
      }
      log(`${signal}: stopping after the current message`);
    });
  }

  do {
    let handled = 0;
    try {
      handled = await processBatch(options, cursor);
    } catch (error) {
      // A locked or half-written database is transient; keep polling.
      log(`poll failed: ${error.message}`);
    }
    if (options.once) break;
    if (handled === 0 || stopping) await sleep(options.intervalMs);
  } while (!stopping);
  log("clip pal agent stopped");
  // A queued job may still be waiting out a usage limit; it is on disk.
  if (!options.once) process.exit(0);
}

main().catch((error) => {
  process.stderr.write(`clip-pal-agent: ${error.message}\n`);
  process.exit(1);
});
