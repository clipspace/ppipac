#!/usr/bin/env node
// clip pal coder mode: turn a chat change request into a real repo change.
//
// How a message becomes a job:
// - scripts/clip-pal-agent.mjs polls the clip pal DM inbox as before.
// - Each message is classified by scripts/lib/clip-pal-coder.mjs#classifyMessage:
//   greetings/thanks and questions (ends with "?" or starts with a question
//   word) stay on the normal chat model; explicit change requests run as jobs,
//   while ambiguous chat verbs ("najdi mi film") need a clear code signal.
// - A change request posts a short "On it: …" ack, then runs one
//   non-interactive opencode session in this repo on branch beta. The prompt
//   carries the chat text plus repo rules (AGENTS.md, tests, commit on beta,
//   push, never touch .opencode/skills/**, no secrets, no release/OTA).
// - The final answer is posted back into the same DM as clip pal: short Czech
//   plain text with what changed, tests, the exact commit hash, and whether an
//   APK/OTA is needed (Jachym ships it). Timeouts/errors get a clear reply.
//
// Guardrails:
// - One job at a time: the agent loop handles messages sequentially and this
//   module also takes .run/clip-pal-coder.lock (atomic O_EXCL, stale pid
//   recovered). No parallel opencode jobs.
// - Bounded runtime: CLIP_PAL_CODER_TIMEOUT_MS (default 20 min). On timeout the
//   whole child process group is terminated (SIGTERM, then SIGKILL) and the
//   chat gets "Zastavil jsem to: … timeout".
// - stdin is /dev/null, stdout/stderr are captured only in memory (capped) and
//   never logged with chat text; secrets-sounding env vars are stripped before
//   spawning opencode. The prompt/log contain no credentials.
// - Leftover uncommitted changes are detected by comparing `git status` before
//   and after; they are reported in the chat reply (never silently committed
//   with other agents' work).
// - Disable: CLIP_PAL_CODER=0 makes every message go to the chat model again.
//   Optional: CLIP_PAL_CODER_MODEL=provider/model, CLIP_PAL_OPENCODE_BIN=path.
//
// The chat loop runs Claude Code instead (`claude` option of runCoderJob, see
// createCoderQueue below); the opencode path stays for manual use.
//
// opencode invocation (flags verified against v2.6.3 `opencode run --help`):
//   opencode run --standalone --agent general --auto --archived \
//     --title "clip pal: <id>" [--model ...] <prompt>
// `--agent general` is required because the global default agent (orchestrator)
// denies edits; `--auto` auto-approves permissions that are not explicitly
// denied (v2.6.3 has no --dangerously-skip-permissions flag); `--standalone`
// uses a private server for a clean headless run; `--archived` keeps scripted
// sessions out of the session list.
//
// Manual dry-run (no opencode, no network):
//   node scripts/clip-pal-coder.mjs --dry-run "přidej tmavý režim"
//   node scripts/clip-pal-coder.mjs --dry-run "jak to funguje?"

import { spawn, spawnSync } from "node:child_process";
import {
  accessSync,
  closeSync,
  existsSync,
  constants as fsConstants,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  ackText,
  buildClaudePrompt,
  buildCoderPrompt,
  classifyMessage,
  claudeArgs,
  formatCoderReply,
  isUsageLimit,
  opencodeArgs,
  plain,
} from "./lib/clip-pal-coder.mjs";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

const DEFAULT_TIMEOUT_MS = 20 * 60 * 1000;
const MAX_CAPTURE = 64 * 1024;
const SENSITIVE_ENV = /(TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|ACCESS_KEY|PRIVATE_KEY)/i;

function isExecutable(path) {
  try {
    accessSync(path, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function findOnPath(name, pathEnv, isExec = isExecutable) {
  for (const dir of String(pathEnv || "").split(":")) {
    if (!dir) continue;
    const full = join(dir, name);
    if (isExec(full)) return full;
  }
  return null;
}

/**
 * Resolve the opencode binary so coder mode also works under a minimal PATH
 * (e.g. a systemd user unit that only sets HOME). Order:
 *   1. CLIP_PAL_OPENCODE_BIN (explicit override),
 *   2. `opencode` found on PATH,
 *   3. ~/.opencode/bin/opencode if it exists and is executable,
 *   4. bare "opencode" (spawn error is reported clearly).
 */
export function resolveOpencodeBin(env = process.env, deps = {}) {
  const isExec = deps.isExecutable || isExecutable;
  if (env.CLIP_PAL_OPENCODE_BIN) return env.CLIP_PAL_OPENCODE_BIN;
  const onPath = findOnPath("opencode", env.PATH, isExec);
  if (onPath) return onPath;
  const home = env.HOME || homedir();
  const fallback = join(home, ".opencode/bin/opencode");
  if (isExec(fallback)) return fallback;
  return "opencode";
}

/** Ordered distinct binaries to try if spawning the configured one gets ENOENT. */
export function opencodeFallbackBins(configured, env = process.env) {
  const home = env.HOME || homedir();
  const onPath = findOnPath("opencode", env.PATH, isExecutable);
  const candidates = [
    configured,
    onPath,
    "opencode",
    join(home, ".opencode/bin/opencode"),
  ].filter(Boolean);
  return [...new Set(candidates)];
}

export function coderConfig(options = {}, env = process.env) {
  const envTimeout = Number(env.CLIP_PAL_CODER_TIMEOUT_MS);
  return {
    enabled: env.CLIP_PAL_CODER !== "0",
    timeoutMs:
      options.coderTimeoutMs ||
      (Number.isFinite(envTimeout) && envTimeout > 0 ? envTimeout : DEFAULT_TIMEOUT_MS),
    opencodeBin: resolveOpencodeBin(env),
    model: env.CLIP_PAL_CODER_MODEL || undefined,
    lockPath: options.coderLockPath || join(repoRoot, ".run/clip-pal-coder.lock"),
  };
}

function cleanEnv(env = process.env) {
  const out = {};
  for (const [key, value] of Object.entries(env)) {
    if (SENSITIVE_ENV.test(key)) continue;
    if (value !== undefined) out[key] = value;
  }
  out.TERM = "dumb";
  return out;
}

function git(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", timeout: 20_000 });
  if (result.status !== 0) return "";
  return (result.stdout || "").trim();
}

function dirtyPaths(cwd) {
  const out = git(cwd, ["status", "--porcelain"]);
  if (!out) return [];
  return out
    .split("\n")
    .filter(Boolean)
    .map((line) => line.slice(3).trim());
}

function acquireLock(path) {
  mkdirSync(dirname(path), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = openSync(path, "wx", 0o600);
      writeSync(fd, `${process.pid}\n`);
      closeSync(fd);
      return () => {
        try {
          unlinkSync(path);
        } catch {
          // already gone
        }
      };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      let pid = 0;
      try {
        pid = Number(readFileSync(path, "utf8").trim());
      } catch {
        // raced with the owner removing it
      }
      if (pid > 1 && pid !== process.pid) {
        try {
          process.kill(pid, 0);
          return null; // live owner
        } catch {
          // stale pid; remove and retry
        }
      }
      try {
        unlinkSync(path);
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** Spawn opencode with stdin closed and a hard timeout on the process group. */
export function runOpencodeProcess({
  bin,
  args,
  cwd,
  timeoutMs,
  env,
  spawnImpl = spawn,
}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawnImpl(bin, args, {
        cwd,
        env,
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      });
    } catch (error) {
      resolve({
        timedOut: false,
        code: null,
        signal: null,
        stdout: "",
        stderr: "",
        error: error.message,
      });
      return;
    }

    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let finished = false;
    const append = (current, chunk) => {
      const text = chunk.toString("utf8");
      if (current.length >= MAX_CAPTURE) return current;
      return (current + text).slice(0, MAX_CAPTURE);
    };
    child.stdout?.on("data", (chunk) => {
      stdout = append(stdout, chunk);
    });
    child.stderr?.on("data", (chunk) => {
      stderr = append(stderr, chunk);
    });

    const finish = (result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearTimeout(hardTimer);
      resolve({ timedOut, ...result });
    };

    let hardTimer;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (child.pid) process.kill(-child.pid, "SIGTERM");
      } catch {
        // already gone
      }
      hardTimer = setTimeout(() => {
        try {
          if (child.pid) process.kill(-child.pid, "SIGKILL");
        } catch {
          // already gone
        }
      }, 5000);
      hardTimer.unref?.();
    }, timeoutMs);
    timer.unref?.();

    child.on("error", (error) => {
      finish({
        code: null,
        signal: null,
        stdout,
        stderr,
        error: error.message,
      });
    });
    child.on("close", (code, signal) => {
      finish({ code, signal, stdout, stderr, error: null });
    });
  });
}

function lastLine(text) {
  const lines = plain(text)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length ? lines[lines.length - 1] : "";
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Has Claude Code already stored a session with this id? */
function claudeSessionExists(sessionId, home = homedir()) {
  const projects = join(home, ".claude/projects");
  try {
    return readdirSync(projects).some((dir) =>
      existsSync(join(projects, dir, `${sessionId}.jsonl`)),
    );
  } catch {
    return false;
  }
}

/**
 * Durable one-at-a-time job queue. Jobs run next to the chat loop, so clip pal
 * keeps answering, and they survive a restart because they stay in `path`
 * until `run` settles them. `run` resolves to "limited" when the account's
 * usage limit is used up (the job waits), false when it could not start, and
 * anything else when it is finished.
 */
export function createCoderQueue({
  path,
  run,
  log = () => {},
  onLimited = () => {},
  limitWaitMs = 30 * 60 * 1000,
  retryWaitMs = 60 * 1000,
  maxAttempts = 3,
}) {
  let jobs = [];
  try {
    const stored = JSON.parse(readFileSync(path, "utf8"));
    if (Array.isArray(stored)) jobs = stored.filter((job) => job?.message?.id);
  } catch (error) {
    if (error.code !== "ENOENT") log(`coder queue unreadable: ${error.message}`);
  }
  let pumping = false;
  const save = () => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(`${path}.tmp`, JSON.stringify(jobs, null, 2), { mode: 0o600 });
    renameSync(`${path}.tmp`, path);
  };
  const settle = (job) => {
    jobs = jobs.filter((entry) => entry !== job);
    save();
  };
  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      while (jobs.length) {
        const job = jobs[0];
        job.attempts = (job.attempts || 0) + 1;
        job.startedAt = Date.now();
        job.waiting = false;
        save();
        let outcome;
        try {
          outcome = await run(job, () => settle(job));
        } catch (error) {
          log(`coder job ${job.message.id} threw: ${error.message}`);
          outcome = false;
        }
        if (!jobs.includes(job)) continue;
        if (outcome === "limited") {
          job.attempts -= 1;
          job.waiting = true;
          if (!job.limitTold) {
            job.limitTold = true;
            await onLimited(job);
          }
          save();
          await sleep(limitWaitMs);
        } else if (outcome === false && job.attempts < maxAttempts) {
          await sleep(retryWaitMs);
        } else {
          settle(job);
        }
      }
    } finally {
      pumping = false;
    }
  }
  return {
    /** Store a job (once per message) and return its position, 1 = next. */
    add(job) {
      let index = jobs.findIndex((entry) => entry.message.id === job.message.id);
      if (index < 0) {
        jobs = [...jobs, job];
        save();
        index = jobs.length - 1;
      }
      return index + 1;
    },
    pump,
    /** What the chat model may truthfully say about running work. */
    status: () =>
      jobs.map((job, index) => ({
        text: String(job.message.text || ""),
        state: job.waiting ? "limited" : index === 0 && job.startedAt ? "running" : "queued",
        minutes: job.startedAt ? Math.round((Date.now() - job.startedAt) / 60_000) : 0,
      })),
  };
}

/**
 * Run one code-change job from a clip pal message.
 *
 * `post(text, key)` posts into the DM via agent-notify and resolves to a
 * boolean. `onJobDone` is awaited before the final reply is posted so the
 * caller can persist completion (advance the cursor): a reply delivery
 * failure then retries only the reply, never the finished opencode job.
 * Returns false only when the job never ran (e.g. another job holds the lock);
 * true once the job completed and its completion was persisted.
 */
export async function runCoderJob({
  message,
  repoRoot: root = repoRoot,
  options,
  log = () => {},
  post,
  runner = runOpencodeProcess,
  onJobDone = () => {},
  postAttempts = 3,
  postRetryDelayMs = 1000,
  claude = null,
  ack = true,
}) {
  const config = coderConfig(options);
  const tool = claude ? "Claude" : "opencode";
  const genZ = options.genZ === true;
  const release = acquireLock(config.lockPath);
  if (!release) {
    log(`coder rowid ${message.rowid} (${message.id}): another job is running, will retry`);
    return false;
  }
  try {
    try {
      if (ack) {
        await post(ackText(message.text, { genZ }), `ppipac:coder-ack:${message.id}`);
      }
    } catch (error) {
      log(`coder ack failed for ${message.id}: ${error.message}`);
    }

    const headBefore = git(root, ["rev-parse", "HEAD"]);
    const dirtyBefore = new Set(dirtyPaths(root));
    const prompt = buildCoderPrompt(message.text, {
      sender: message.sender_name || "Jachym",
      genZ,
      attachments: message.attachments,
    });
    const args = claude
      ? claudeArgs(
          buildClaudePrompt(message.text, {
            sender: message.sender_name || "Jachym",
            genZ,
            context: claude.context,
          }),
          {
            sessionId: message.id,
            resume: claudeSessionExists(message.id),
            addDir: claude.addDir,
          },
        )
      : opencodeArgs(prompt, {
          title: `clip pal: ${message.id}`,
          model: config.model,
        });
    const bin = claude ? claude.bin : config.opencodeBin;

    log(
      `coder rowid ${message.rowid} (${message.id}): starting ` +
        `(${bin}${claude ? "" : " agent general"}, timeout ${config.timeoutMs} ms)`,
    );
    const started = Date.now();
    const envForRun = cleanEnv(process.env);
    // Without this a headless run gives up on background helpers after 10 min.
    if (claude) envForRun.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS = "0";
    const runArgs = {
      args,
      cwd: root,
      timeoutMs: config.timeoutMs,
      env: envForRun,
    };
    let result = await runner({ ...runArgs, bin });
    if (claude && isUsageLimit(result)) {
      log(`coder rowid ${message.rowid} (${message.id}): usage limit, will continue later`);
      return "limited";
    }
    if (!claude && result.error && /ENOENT/.test(result.error)) {
      for (const bin of opencodeFallbackBins(config.opencodeBin, process.env)) {
        if (bin === config.opencodeBin) continue;
        log(
          `coder rowid ${message.rowid} (${message.id}): ` +
            `${config.opencodeBin} spawn ENOENT, retrying with ${bin}`,
        );
        result = await runner({ ...runArgs, bin });
        if (!(result.error && /ENOENT/.test(result.error))) break;
      }
    }
    const durationMs = Date.now() - started;

    const headAfter = git(root, ["rev-parse", "HEAD"]);
    const commit =
      headAfter && headAfter !== headBefore ? headAfter : null;
    const leftover = dirtyPaths(root)
      .filter((path) => !dirtyBefore.has(path))
      .slice(0, 8);

    let reply;
    if (result.timedOut) {
      log(
        `coder rowid ${message.rowid} (${message.id}): timed out after ` +
          `${durationMs} ms; process group stopped`,
      );
      reply = formatCoderReply(
        {
          timedOut: true,
          timeoutMs: config.timeoutMs,
          commit,
          leftover,
        },
        { genZ, tool },
      );
    } else if (result.error || result.code !== 0) {
      const detail =
        lastLine(result.stderr) ||
        lastLine(result.stdout) ||
        result.error ||
        `${tool} exit ${result.code ?? "?"}${result.signal ? ` (${result.signal})` : ""}`;
      log(
        `coder rowid ${message.rowid} (${message.id}): failed ` +
          `(code ${result.code ?? "?"}, ${durationMs} ms)`,
      );
      reply = formatCoderReply(
        {
          ok: false,
          error: `${tool} selhal: ${detail}`,
          commit,
          leftover,
        },
        { genZ, tool },
      );
    } else {
      const summary = result.stdout || result.stderr || "";
      log(
        `coder rowid ${message.rowid} (${message.id}): done ` +
          `(commit ${commit ? commit.slice(0, 12) : "none"}, ${durationMs} ms)`,
      );
      reply = formatCoderReply(
        {
          ok: true,
          summary,
          commit,
          head: headAfter,
          leftover,
        },
        { genZ, tool },
      );
    }

    // Persist job completion before posting the reply. If the reply POST
    // fails, only the delivery is retried; the opencode job never re-runs.
    try {
      await onJobDone({ message, reply, commit, result });
    } catch (error) {
      log(`coder completion hook failed for ${message.id}: ${error.message}`);
    }

    const attempts = Math.max(1, Number(postAttempts) || 1);
    let posted = false;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        posted = Boolean(await post(reply, `ppipac:reply:${message.id}`));
      } catch (error) {
        log(
          `coder rowid ${message.rowid} (${message.id}): final reply attempt ` +
            `${attempt}/${attempts} threw: ${error.message}`,
        );
        posted = false;
      }
      if (posted) break;
      if (attempt < attempts) {
        log(
          `coder rowid ${message.rowid} (${message.id}): final reply attempt ` +
            `${attempt}/${attempts} failed, retrying`,
        );
        if (postRetryDelayMs > 0) await sleep(postRetryDelayMs);
      }
    }
    log(
      `coder rowid ${message.rowid} (${message.id}): final reply ` +
        `${posted ? "posted" : "failed after retries"}`,
    );
    // Completion already persisted above: even a gave-up reply delivery must
    // not cause processBatch to retry and re-run the finished job.
    return true;
  } finally {
    release();
  }
}

/* ------------------------------------------------------------------------- */
/* CLI: dry-run classifier / prompt preview                                  */
/* ------------------------------------------------------------------------- */

function cli(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(
      "usage: node scripts/clip-pal-coder.mjs --dry-run <message>\n" +
        "  --dry-run only prints the classification and would-be prompt; no opencode runs.\n" +
        "  Env: CLIP_PAL_CODER=0 disables coder mode, CLIP_PAL_CODER_TIMEOUT_MS,\n" +
        "       CLIP_PAL_CODER_MODEL, CLIP_PAL_OPENCODE_BIN.\n",
    );
    return;
  }
  const argvWithoutFlag = argv.filter((arg) => arg !== "--dry-run");
  const message = argvWithoutFlag.join(" ").trim();
  if (!message) {
    process.stderr.write("clip-pal-coder: give a message, e.g. --dry-run \"přidej ...\"\n");
    process.exitCode = 2;
    return;
  }
  const kind = classifyMessage(message);
  const config = coderConfig({});
  process.stdout.write(`classification: ${kind} (coder enabled: ${config.enabled})\n`);
  if (kind === "coder") {
    process.stdout.write("--- prompt ---\n");
    process.stdout.write(`${buildCoderPrompt(message, { sender: "Jachym" })}\n`);
    process.stdout.write("--- opencode args (prompt elided) ---\n");
    process.stdout.write(
      `${JSON.stringify(opencodeArgs("<PROMPT>", { title: "clip pal: <id>", model: config.model }), null, 2)}\n`,
    );
  }
}

const invokedDirectly =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) cli(process.argv.slice(2));
