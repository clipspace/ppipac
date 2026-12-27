#!/usr/bin/env node
// ppipac health watchdog: one check cycle per invocation (systemd timer).
//
// Monitors the local ppipac stack (server, WhatsApp bridge, chat bridge, Meta
// bridge, web) and the watched WhatsApp account(s). Sends alerts over ntfy,
// mail and (when the server is up) a ppipac inbox DM. Alerts are deduplicated,
// reminded while a problem persists, and followed by a recovery notice.
//
//   node scripts/ppipac-watchdog.mjs
//   node scripts/ppipac-watchdog.mjs --dry-run
//   node scripts/ppipac-watchdog.mjs --simulate whatsapp-disconnected --dry-run
//   node scripts/ppipac-watchdog.mjs --test-notify "ppipac watchdog test"
//
// Never prints secrets from deploy/.env, phone numbers or message contents.

import {
  appendFileSync,
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { execFile } from "node:child_process";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(import.meta.url);
const repoRoot = dirname(dirname(scriptPath));

const WATCH_USERNAMES_DEFAULT = ["jachymsolta"];
const STACK_FAILS = 2;
const REMIND_SECONDS_DEFAULT = 6 * 3600;
const MAIL_FROM = "agent@bot.solta.tech";
const MAIL_TO = "jachym@solta.tech";
const RECOVERY_TITLE = "✅ ppipac zase funguje";
const RECOVERY_PRIORITY = 3;
const RECOVERY_TAGS = ["white_check_mark"];

const CONDITIONS = {
  "stack-down": {
    title: "ppipac neběží",
    grace: 0,
    priority: 5,
    tags: ["rotating_light"],
    recoveryLabel: "ppipac stack je znovu v provozu",
  },
  "whatsapp-logged-out": {
    title: "ppipac: WhatsApp odpojen",
    grace: 0,
    priority: 5,
    tags: ["warning"],
    recoveryLabel: "WhatsApp účet je znovu přihlášený",
  },
  "whatsapp-pairing": {
    title: "ppipac: WhatsApp čeká na spárování",
    grace: 300,
    priority: 4,
    tags: ["link"],
    recoveryLabel: "WhatsApp je spárovaný",
  },
  "whatsapp-disconnected": {
    title: "ppipac: WhatsApp není připojený",
    grace: 180,
    priority: 4,
    tags: ["lock"],
    recoveryLabel: "WhatsApp session je znovu připojená",
    // Routine after every stack restart/update: the vault stays locked until
    // opened, so the session is briefly disconnected and then reconnects.
    // Track it in state/log but do not notify unless explicitly re-enabled.
    silent: true,
    silentEnv: "PPIPAC_WATCHDOG_NOTIFY_WHATSAPP_DISCONNECTED",
  },
  "whatsapp-status-unknown": {
    title: "ppipac: stav WhatsApp nejde zjistit",
    grace: 60,
    priority: 4,
    tags: ["question"],
    recoveryLabel: "stav WhatsApp je znovu dostupný",
  },
};
const CONDITION_ORDER = [
  "stack-down",
  "whatsapp-logged-out",
  "whatsapp-pairing",
  "whatsapp-disconnected",
  "whatsapp-status-unknown",
];
const WHATSAPP_CONDITIONS = CONDITION_ORDER.filter((id) => id !== "stack-down");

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

const fileEnv = readEnvFile(join(repoRoot, "deploy", ".env"));
const cfg = (key) => process.env[key] || fileEnv[key] || "";

function usage() {
  console.log(
    [
      "usage: node scripts/ppipac-watchdog.mjs [options]",
      "",
      "  --dry-run                 run one cycle, print JSON summary, write nothing",
      "  --state PATH              state file (default .run/ppipac-watchdog.json)",
      "  --log PATH                log file (default .run/ppipac-watchdog.log)",
      "  --simulate COND_ID        force a condition's observation (repeatable)",
      "  --test-notify [TEXT]      send one real test notification via all channels",
      "  --verbose                 print diagnostics to stderr",
      "  --help                    show this help",
      "",
      "condition ids: " + CONDITION_ORDER.join(", "),
      "env: PPIPAC_WATCHDOG_USERS, PPIPAC_WATCHDOG_REMIND_SECONDS,",
      "     PPIPAC_WATCHDOG_GRACE_SCALE, PPIPAC_WATCHDOG_GRACE_SECONDS,",
      "     PPIPAC_WATCHDOG_STATE, PPIPAC_WATCHDOG_LOG,",
      "     PPIPAC_WATCHDOG_NOTIFY_WHATSAPP_DISCONNECTED=1 (re-enable muted WA disconnect alerts)",
    ].join("\n"),
  );
}

function parseArgs(argv) {
  const opts = {
    dryRun: false,
    verbose: false,
    testNotify: false,
    testText: null,
    state: null,
    log: null,
    simulate: new Set(),
  };
  const needValue = (flag, i) => {
    const value = argv[i];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`${flag} needs a value`);
    }
    return value;
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      usage();
      process.exit(0);
    } else if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "--verbose") {
      opts.verbose = true;
    } else if (arg === "--state") {
      opts.state = needValue(arg, (i += 1));
    } else if (arg.startsWith("--state=")) {
      opts.state = arg.slice("--state=".length);
    } else if (arg === "--log") {
      opts.log = needValue(arg, (i += 1));
    } else if (arg.startsWith("--log=")) {
      opts.log = arg.slice("--log=".length);
    } else if (arg === "--simulate") {
      const value = needValue(arg, (i += 1));
      for (const id of value.split(",").map((s) => s.trim()).filter(Boolean)) {
        opts.simulate.add(id);
      }
    } else if (arg.startsWith("--simulate=")) {
      const value = arg.slice("--simulate=".length);
      for (const id of value.split(",").map((s) => s.trim()).filter(Boolean)) {
        opts.simulate.add(id);
      }
    } else if (arg === "--test-notify") {
      opts.testNotify = true;
      const words = [];
      while (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
        words.push(argv[(i += 1)]);
      }
      if (words.length) opts.testText = words.join(" ");
    } else if (arg.startsWith("--test-notify=")) {
      opts.testNotify = true;
      opts.testText = arg.slice("--test-notify=".length);
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  for (const id of opts.simulate) {
    if (!CONDITIONS[id]) {
      throw new Error(`unknown condition id: ${id} (known: ${CONDITION_ORDER.join(", ")})`);
    }
  }
  if (opts.state !== null && !opts.state) throw new Error("--state needs a value");
  if (opts.log !== null && !opts.log) throw new Error("--log needs a value");
  return opts;
}

// ---------- small utilities ----------

function iso(ms = Date.now()) {
  return new Date(ms).toISOString();
}

function oneLine(value, max = 180) {
  if (value === null || value === undefined) return "";
  const text = String(value).replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function sanitizeError(value) {
  if (value === null || value === undefined) return null;
  let text = oneLine(value, 160);
  if (!text) return null;
  // Redact anything that looks like a phone number; errors must never leak one.
  text = text.replace(/\+?\d(?:[\s().-]?\d){6,}/g, "[číslo]");
  return text;
}

function netError(error) {
  if (!error) return "unknown error";
  if (error.name === "TimeoutError" || error.name === "AbortError") return "timeout";
  return sanitizeError(error.cause?.code || error.message || "network error") || "network error";
}

function trimSlash(url) {
  return String(url).replace(/\/+$/, "");
}

function warning(verbose, messages, text) {
  messages.push(text);
  if (verbose) console.error(`ppipac-watchdog: ${text}`);
}

function runCommand(command, args, { timeout = 15000, input = null, cwd = null } = {}) {
  return new Promise((resolvePromise) => {
    const child = execFile(
      command,
      args,
      { timeout, maxBuffer: 1024 * 1024, encoding: "utf8", cwd: cwd || repoRoot },
      (error, stdout, stderr) => {
        resolvePromise({
          ok: !error,
          error,
          stdout: stdout || "",
          stderr: stderr || "",
        });
      },
    );
    if (input !== null) {
      child.stdin.on("error", () => {});
      child.stdin.end(input);
    }
  });
}

// ---------- config (read once, never printed) ----------

const PORT = cfg("PORT") || "18090";
const BRIDGE_URL = trimSlash(
  cfg("BRIDGE_URL") || `http://127.0.0.1:${cfg("BRIDGE_PORT") || "18091"}`,
);
const BRIDGE_CHAT_URL = trimSlash(
  cfg("BRIDGE_CHAT_URL") || `http://127.0.0.1:${cfg("BRIDGE_CHAT_PORT") || "18101"}`,
);
const BRIDGE_META_URL = trimSlash(
  cfg("BRIDGE_META_URL") || `http://127.0.0.1:${cfg("BRIDGE_META_PORT") || "18102"}`,
);
const WEB_URL = trimSlash(cfg("WEB_URL") || `http://127.0.0.1:${cfg("WEB_PORT") || "18092"}`);
const SERVER_URL = `http://127.0.0.1:${PORT}`;
const BRIDGE_TOKEN = cfg("BRIDGE_TOKEN");
const AGENT_TOKEN = cfg("AGENT_TOKEN");
const NTFY_URL = cfg("NTFY_URL");
const NTFY_TOPIC = cfg("NTFY_TOPIC");
const NTFY_TOKEN = cfg("NTFY_TOKEN");
const DB_PATH = process.env.PPIPAC_WATCHDOG_DB || join(repoRoot, "data", "server.db");
const WATCH_USERNAMES = (process.env.PPIPAC_WATCHDOG_USERS || WATCH_USERNAMES_DEFAULT.join(","))
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
// The inbox DM is an operator notification for Jáchym; use his account even
// when other users are watched or the instance has multiple accounts.
const INBOX_USER = process.env.PPIPAC_WATCHDOG_INBOX_USER || "jachymsolta";

function numericEnv(name) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

const REMIND_SECONDS = Math.max(0, numericEnv("PPIPAC_WATCHDOG_REMIND_SECONDS") ?? REMIND_SECONDS_DEFAULT);

function graceSeconds(condId) {
  // stack-down is gated by STACK_FAILS consecutive failed cycles, not time.
  if (condId === "stack-down") return 0;
  const fixed = numericEnv("PPIPAC_WATCHDOG_GRACE_SECONDS");
  if (fixed !== null) return Math.max(0, fixed);
  const scale = numericEnv("PPIPAC_WATCHDOG_GRACE_SCALE");
  const multiplier = scale === null ? 1 : Math.max(0, scale);
  return CONDITIONS[condId].grace * multiplier;
}

function notificationsEnabled(condId) {
  const meta = CONDITIONS[condId];
  if (!meta || !meta.silent) return true;
  return meta.silentEnv ? numericEnv(meta.silentEnv) === 1 : false;
}

// ---------- lock ----------

const defaultStatePath = join(repoRoot, ".run", "ppipac-watchdog.json");
const defaultLogPath = join(repoRoot, ".run", "ppipac-watchdog.log");
const defaultLockPath = join(repoRoot, ".run", "ppipac-watchdog.lock");

function resolvePaths(opts) {
  const statePath = resolve(opts.state || process.env.PPIPAC_WATCHDOG_STATE || defaultStatePath);
  const logPath = resolve(opts.log || process.env.PPIPAC_WATCHDOG_LOG || defaultLogPath);
  let lockPath;
  if (process.env.PPIPAC_WATCHDOG_LOCK) {
    lockPath = resolve(process.env.PPIPAC_WATCHDOG_LOCK);
  } else if (statePath !== resolve(defaultStatePath)) {
    // A custom state path (tests) gets a sibling lock so it never races the
    // real timer's lock.
    const stem = basename(statePath).replace(/\.json$/i, "");
    lockPath = join(dirname(statePath), `${stem}.lock`);
  } else {
    lockPath = defaultLockPath;
  }
  return { statePath, logPath, lockPath };
}

function acquireLock(lockPath) {
  mkdirSync(dirname(lockPath), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = openSync(lockPath, "wx", 0o600);
      writeSync(fd, `${process.pid}\n${Date.now()}\n`);
      closeSync(fd);
      return { acquired: true };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      let stale = false;
      try {
        const st = statSync(lockPath);
        stale = Date.now() - st.mtimeMs > 120000;
      } catch {
        continue; // lock vanished between open and stat; retry
      }
      if (!stale) return { acquired: false };
      try {
        unlinkSync(lockPath);
      } catch {
        // Someone else removed it; retry once anyway.
      }
    }
  }
  return { acquired: false };
}

function releaseLock(lockPath) {
  try {
    const text = readFileSync(lockPath, "utf8");
    if (text.startsWith(`${process.pid}\n`)) unlinkSync(lockPath);
  } catch {
    // Best-effort cleanup.
  }
}

// ---------- state ----------

function freshState() {
  return {
    version: 1,
    stackFailStreak: 0,
    stackFirstFailAt: null,
    pending: {},
    conditions: {},
    updatedAt: null,
  };
}

function normalizeState(raw) {
  const state = freshState();
  if (!raw || typeof raw !== "object") return state;
  if (Number.isFinite(raw.stackFailStreak) && raw.stackFailStreak > 0) {
    state.stackFailStreak = Math.floor(raw.stackFailStreak);
  }
  if (typeof raw.stackFirstFailAt === "string") state.stackFirstFailAt = raw.stackFirstFailAt;
  if (raw.pending && typeof raw.pending === "object" && !Array.isArray(raw.pending)) {
    for (const [id, ts] of Object.entries(raw.pending)) {
      if (CONDITIONS[id] && typeof ts === "string") state.pending[id] = ts;
    }
  }
  if (raw.conditions && typeof raw.conditions === "object" && !Array.isArray(raw.conditions)) {
    for (const [id, cond] of Object.entries(raw.conditions)) {
      if (!CONDITIONS[id] || !cond || typeof cond !== "object") continue;
      const since = typeof cond.since === "string" ? cond.since : iso();
      state.conditions[id] = {
        since,
        lastAlertAt: typeof cond.lastAlertAt === "string" ? cond.lastAlertAt : null,
        alertCount: Number.isFinite(cond.alertCount) ? Math.max(0, Math.floor(cond.alertCount)) : 0,
        detail: typeof cond.detail === "string" ? cond.detail : "",
      };
    }
  }
  if (typeof raw.updatedAt === "string") state.updatedAt = raw.updatedAt;
  return state;
}

function readState(statePath, warnings, verbose) {
  if (!existsSync(statePath)) return { state: freshState(), exists: false };
  try {
    const parsed = JSON.parse(readFileSync(statePath, "utf8"));
    return { state: normalizeState(parsed), exists: true };
  } catch (error) {
    warning(verbose, warnings, `state read failed: ${oneLine(error.message, 80)}`);
    // Treat a corrupt state as missing so the next non-dry run repairs it.
    return { state: freshState(), exists: false };
  }
}

function stateSnapshot(state) {
  return JSON.stringify({
    version: 1,
    stackFailStreak: state.stackFailStreak,
    stackFirstFailAt: state.stackFirstFailAt,
    pending: state.pending,
    conditions: state.conditions,
  });
}

function writeStateAtomic(statePath, state) {
  mkdirSync(dirname(statePath), { recursive: true });
  const tmp = `${statePath}.tmp.${process.pid}`;
  try {
    writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, statePath);
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch {
      // ignore cleanup failure
    }
    throw error;
  }
}

// ---------- logging ----------

function appendLogLine(logPath, line) {
  mkdirSync(dirname(logPath), { recursive: true });
  appendFileSync(logPath, `${line}\n`, { mode: 0o600 });
  try {
    chmodSync(logPath, 0o600);
    const st = statSync(logPath);
    if (st.size > 512 * 1024) {
      const lines = readFileSync(logPath, "utf8").split("\n");
      if (lines.length && lines[lines.length - 1] === "") lines.pop();
      writeFileSync(logPath, `${lines.slice(-1000).join("\n")}\n`, { mode: 0o600 });
      chmodSync(logPath, 0o600);
    }
  } catch {
    // Log rotation is best-effort; never fail a cycle over it.
  }
}

function appendLogSafe(logPath, line, verbose = false) {
  try {
    appendLogLine(logPath, line);
  } catch (error) {
    if (verbose) {
      console.error(`ppipac-watchdog: log write failed: ${oneLine(error.message, 80)}`);
    }
  }
}

// ---------- liveness checks ----------

async function fetchWithTimeout(url, options = {}, timeoutMs = 5000) {
  return fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
}

async function checkHealthEndpoint(name, url, timeoutMs = 5000) {
  try {
    const res = await fetchWithTimeout(url, {}, timeoutMs);
    const text = await res.text().catch(() => "");
    if (res.status !== 200) return { name, ok: false, error: `HTTP ${res.status}` };
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed.status === "string" && parsed.status !== "ok") {
        return { name, ok: false, error: `status=${oneLine(parsed.status, 40)}` };
      }
    } catch {
      // A 200 non-JSON body is still alive; only the status code matters.
    }
    return { name, ok: true, error: null };
  } catch (error) {
    return { name, ok: false, error: netError(error) };
  }
}

async function checkWeb(timeoutMs = 5000) {
  try {
    const res = await fetchWithTimeout(`${WEB_URL}/`, {}, timeoutMs);
    await res.text().catch(() => {});
    if (res.status < 500) return { name: "web", ok: true, error: null };
    return { name: "web", ok: false, error: `HTTP ${res.status}` };
  } catch (error) {
    return { name: "web", ok: false, error: netError(error) };
  }
}

async function checkServerHealth(timeoutMs = 4000) {
  const result = await checkHealthEndpoint("server", `${SERVER_URL}/api/v1/health`, timeoutMs);
  return result.ok;
}

async function checkStack() {
  const results = await Promise.all([
    checkHealthEndpoint("server", `${SERVER_URL}/api/v1/health`),
    checkHealthEndpoint("whatsapp-bridge", `${BRIDGE_URL}/health`),
    checkHealthEndpoint("bridge-chat", `${BRIDGE_CHAT_URL}/health`),
    checkHealthEndpoint("bridge-meta", `${BRIDGE_META_URL}/health`),
    checkWeb(),
  ]);
  const components = {};
  const failed = [];
  for (const result of results) {
    components[result.name] = { ok: result.ok, error: result.error };
    if (!result.ok) failed.push({ name: result.name, error: result.error || "failed" });
  }
  return { ok: failed.length === 0, failed, components };
}

async function getSystemdState() {
  const res = await runCommand("systemctl", ["--user", "is-active", "ppipac-stack.service"], {
    timeout: 3000,
  });
  const fromStdout = res.stdout.trim().split("\n")[0];
  const fromStderr = res.stderr.trim().split("\n")[0];
  const state = fromStdout || fromStderr || "unknown";
  return /^[a-z-]+$/.test(state) ? state : "unknown";
}

function isServerComponentOk(stackCheck) {
  return Boolean(stackCheck.components?.server?.ok);
}

// ---------- database (read-only) ----------

const PY_READ_DB = `
import sys, sqlite3, json
path = sys.argv[1]
names = sys.argv[2:]
if not names:
    print(json.dumps({"users": []}))
    raise SystemExit(0)
con = sqlite3.connect("file:" + path + "?mode=ro", uri=True, timeout=3)
con.row_factory = sqlite3.Row
placeholders = ",".join("?" for _ in names)
rows = con.execute(
    "select u.id as id, u.username as username, w.state as state, "
    "w.last_error as last_error, w.updated_at as updated_at "
    "from users u left join whatsapp_status w on w.user_id = u.id "
    "where u.username in (" + placeholders + ")",
    names,
).fetchall()
print(json.dumps({"users": [dict(row) for row in rows]}))
con.close()
`;

async function readDbStatuses(usernames) {
  const res = await runCommand("python3", ["-c", PY_READ_DB, DB_PATH, ...usernames], {
    timeout: 5000,
  });
  if (!res.ok) {
    const lines = res.stderr
      .trim()
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    const detail = lines[lines.length - 1] || res.error?.message || "python3 failed";
    return { ok: false, error: sanitizeError(detail) || "DB read failed", users: {} };
  }
  try {
    const parsed = JSON.parse(res.stdout);
    const users = {};
    for (const row of parsed.users || []) {
      if (row && typeof row.username === "string") users[row.username] = row;
    }
    return { ok: true, error: null, users };
  } catch (error) {
    return {
      ok: false,
      error: `DB output parse failed: ${oneLine(error.message, 60)}`,
      users: {},
    };
  }
}

async function fetchBridgeStatus(userId) {
  if (!userId) return { ok: false, error: "no user id" };
  if (!BRIDGE_TOKEN) return { ok: false, error: "missing bridge token" };
  try {
    const res = await fetchWithTimeout(
      `${BRIDGE_URL}/sessions/${encodeURIComponent(userId)}/status`,
      { headers: { "x-bridge-token": BRIDGE_TOKEN } },
      5000,
    );
    if (!res.ok) {
      await res.text().catch(() => {});
      return { ok: false, error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    if (!data || typeof data !== "object") return { ok: false, error: "invalid status JSON" };
    return {
      ok: true,
      data: {
        state: typeof data.state === "string" ? data.state : "unknown",
        connected: Boolean(data.connected),
        last_error: sanitizeError(data.last_error),
        last_error_code: sanitizeError(data.last_error_code),
        updated_at: typeof data.updated_at === "string" ? data.updated_at : null,
      },
    };
  } catch (error) {
    return { ok: false, error: netError(error) };
  }
}

// ---------- observations and Czech alert copy ----------

function buildStackObs(failed, systemdState) {
  const names = failed.map((f) => f.name).join(", ") || "unknown";
  const detailed = failed
    .map((f) => (f.error && f.error !== "simulated" ? `${f.name}(${f.error})` : f.name))
    .join(", ");
  return {
    detail: oneLine(`failed=${detailed || names}; systemd=${systemdState}`, 240),
    failed,
    systemd: systemdState,
  };
}

function addWaEntry(obs, id, entry) {
  if (!obs.has(id)) obs.set(id, { entries: [], detail: "" });
  obs.get(id).entries.push(entry);
}

function finalizeWaDetails(obs) {
  for (const [id, o] of obs) {
    if (id === "stack-down" || !o.entries) continue;
    o.detail = oneLine(
      o.entries
        .map((e) => {
          if (e.simulated) return `user=${e.user}: simulated`;
          const bits = [`user=${e.user}`];
          if (e.liveState) bits.push(`live=${e.liveState}`);
          else if (e.liveError) bits.push(`live_err=${e.liveError}`);
          if (e.dbState) bits.push(`db=${e.dbState}`);
          if (e.code) bits.push(`code=${e.code}`);
          else if (e.lastError) bits.push(`err=${e.lastError}`);
          else if (e.liveError) bits.push(`err=${e.liveError}`);
          return bits.join(" ");
        })
        .join("; "),
      300,
    );
  }
}

function usersSuffix(entries) {
  const users = [...new Set(entries.map((e) => e.user).filter(Boolean))];
  return users.length > 1 ? ` (${users.join(", ")})` : "";
}

function minutesAgo(sinceIso, nowMs) {
  const started = Date.parse(sinceIso);
  if (!Number.isFinite(started)) return 1;
  return Math.max(1, Math.floor(Math.max(0, nowMs - started) / 60000));
}

function firstError(entries) {
  for (const e of entries || []) {
    const candidate = e.code || e.lastError || e.liveError || null;
    if (candidate) return candidate;
  }
  return null;
}

function composeConditionMessage(condId, o, sinceIso, nowMs) {
  if (condId === "stack-down") {
    const failed = o?.failed || [];
    const names = failed.map((f) => f.name).join(", ") || "neznámé komponenty";
    const systemdState = o?.systemd || "unknown";
    return `Nefunguje: ${names}. Restart: systemctl --user restart ppipac-stack.service (${systemdState}).`;
  }

  const entries = o?.entries || [];
  const suffix = usersSuffix(entries);
  const err = firstError(entries);

  if (condId === "whatsapp-logged-out") {
    const reasons = [
      ...new Set(
        entries.map((e) => e.code || e.lastError || (e.simulated ? "simulated" : "error")),
      ),
    ].filter(Boolean);
    const reason = reasons.join(", ") || "error";
    const who =
      [...new Set(entries.map((e) => e.user).filter(Boolean))].length > 1
        ? `WhatsApp účty${suffix} jsou odpojené`
        : `WhatsApp účet${suffix} je odpojený`;
    return `${who} (${reason}) — zprávy se nenačítají. Přihlas WhatsApp znovu v ppipac appce.`;
  }

  if (condId === "whatsapp-pairing") {
    const mins = minutesAgo(sinceIso, nowMs);
    let msg = `Spárování není hotové už ${mins} min — otevři appku a dokonči ho.`;
    if (err) msg += ` Chyba: ${err}.`;
    return msg;
  }

  if (condId === "whatsapp-disconnected") {
    const mins = minutesAgo(sinceIso, nowMs);
    let msg = `WhatsApp session${suffix} neběží už ${mins} min. Nejpravděpodobněji zamčený vault po restartu — otevři ppipac appku a odemkni.`;
    if (err) msg += ` Chyba: ${err}.`;
    const dbStates = [
      ...new Set(
        entries
          .filter((e) => e.dbState && e.dbState !== "connected")
          .map((e) => e.dbState),
      ),
    ];
    if (dbStates.length) msg += ` DB hlásí ${dbStates.join(", ")}.`;
    return msg;
  }

  if (condId === "whatsapp-status-unknown") {
    const errText = err || "bridge neodpovídá";
    return `Stav WhatsApp session nejde zjistit (${errText}) — zkontroluj appku / bridge.`;
  }

  return "ppipac hlásí problém.";
}

// ---------- notifications ----------

async function sendNtfy({ title, message, priority, tags }) {
  if (!NTFY_URL || !NTFY_TOPIC) return { status: "err", error: "ntfy not configured" };
  try {
    const headers = { "content-type": "application/json" };
    if (NTFY_TOKEN) headers.authorization = `Bearer ${NTFY_TOKEN}`;
    const res = await fetchWithTimeout(
      NTFY_URL,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ topic: NTFY_TOPIC, title, message, priority, tags }),
      },
      6000,
    );
    await res.text().catch(() => {});
    if (!res.ok) return { status: "err", error: `HTTP ${res.status}` };
    return { status: "ok", error: null };
  } catch (error) {
    return { status: "err", error: netError(error) };
  }
}

async function sendMail({ title, message }) {
  const subject = Buffer.from(title, "utf8").toString("base64");
  const msg = [
    `From: ppipac watchdog <${MAIL_FROM}>`,
    `To: ${MAIL_TO}`,
    `Subject: =?UTF-8?B?${subject}?=`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    message,
    "",
    "--",
    "ppipac health watchdog",
  ].join("\r\n");
  const res = await runCommand("msmtp", ["-a", "bot", "-t"], { timeout: 15000, input: msg });
  if (!res.ok) {
    const detail = res.stderr || res.error?.message || "msmtp failed";
    return { status: "err", error: sanitizeError(detail) || "msmtp failed" };
  }
  return { status: "ok", error: null };
}

async function sendInbox({ title, message, idempotencyKey }, inboxAllowed) {
  if (!inboxAllowed) return { status: "skipped", error: null };
  if (!AGENT_TOKEN) return { status: "skipped", error: null };
  const text = `${title}\n${message}`;
  const res = await runCommand(
    process.execPath,
    [
      join(repoRoot, "scripts", "agent-notify.mjs"),
      "--user",
      INBOX_USER,
      "--key",
      idempotencyKey,
      text,
    ],
    { timeout: 15000, cwd: repoRoot },
  );
  if (!res.ok) {
    const detail = res.stderr || res.error?.message || "agent-notify failed";
    return { status: "err", error: sanitizeError(detail) || "agent-notify failed" };
  }
  return { status: "ok", error: null };
}

async function dispatchNotification(action, { inboxAllowed }) {
  const [ntfy, mail, inbox] = await Promise.all([
    sendNtfy(action),
    sendMail(action),
    sendInbox(action, inboxAllowed),
  ]);
  const channels = { ntfy: ntfy.status, mail: mail.status, inbox: inbox.status };
  const errors = {};
  if (ntfy.error) errors.ntfy = ntfy.error;
  if (mail.error) errors.mail = mail.error;
  if (inbox.error) errors.inbox = inbox.error;
  const anyOk = Object.values(channels).some((s) => s === "ok");
  return { channels, errors, anyOk };
}

function aggregateChannels(notifications, key) {
  const statuses = notifications.map((n) => n.channels[key]).filter(Boolean);
  if (!statuses.length) return "-";
  if (statuses.includes("err")) return "err";
  if (statuses.includes("ok")) return "ok";
  if (statuses.includes("skipped")) return "skipped";
  return statuses[0];
}

function sentSummary(notifications) {
  if (!notifications.length) return "-";
  return `ntfy:${aggregateChannels(notifications, "ntfy")},mail:${aggregateChannels(
    notifications,
    "mail",
  )},inbox:${aggregateChannels(notifications, "inbox")}`;
}

// ---------- one watchdog cycle ----------

function applyActionResult(action, state, nowIso, delivered) {
  const cond = state.conditions[action.condId];
  if (!cond) return;
  if (action.type === "recovery") {
    if (delivered) delete state.conditions[action.condId];
    return;
  }
  if (delivered) {
    cond.lastAlertAt = nowIso;
    cond.alertCount = (cond.alertCount || 0) + 1;
  }
}

async function runCycle(opts, paths) {
  const nowMs = Date.now();
  const nowIso = iso(nowMs);
  const warnings = [];
  const { statePath } = paths;

  const stateResult = readState(statePath, warnings, opts.verbose);
  const state = stateResult.state;
  const initialSnapshot = stateSnapshot(state);

  // a) Stack liveness.
  const stackSimulated = opts.simulate.has("stack-down");
  const stackCheck = stackSimulated
    ? {
        ok: false,
        failed: [{ name: "simulated", error: "simulated" }],
        components: { server: { ok: false, error: "simulated" } },
        simulated: true,
      }
    : await checkStack();
  let systemdState = null;
  if (!stackCheck.ok) systemdState = await getSystemdState();

  if (stackCheck.ok) {
    state.stackFailStreak = 0;
    state.stackFirstFailAt = null;
  } else {
    state.stackFailStreak = (state.stackFailStreak || 0) + 1;
    if (!state.stackFirstFailAt) state.stackFirstFailAt = nowIso;
  }
  const stackObserved = !stackCheck.ok && state.stackFailStreak >= STACK_FAILS;

  const obs = new Map();
  if (stackObserved) {
    obs.set("stack-down", buildStackObs(stackCheck.failed, systemdState || "unknown"));
  }

  // b) WhatsApp conditions (skipped entirely while the stack liveness fails).
  let liveStackOk = stackCheck.ok;
  let userSummaries = [];
  let dbError = null;
  let waSummary = "skipped";
  let waReliable = false;

  if (!liveStackOk) {
    for (const id of WHATSAPP_CONDITIONS) {
      if (opts.simulate.has(id)) {
        warning(opts.verbose, warnings, `simulated ${id} ignored: stack liveness failed`);
      }
    }
  }

  if (liveStackOk) {
    const dbResult = await readDbStatuses(WATCH_USERNAMES);
    if (!dbResult.ok) {
      dbError = dbResult.error;
      warning(opts.verbose, warnings, `DB read failed, continuing with live status only: ${dbError}`);
    }

    const users = [];
    for (const username of WATCH_USERNAMES) {
      const row = dbResult.users[username] || null;
      const userId = row?.id ? String(row.id) : null;
      const dbState = typeof row?.state === "string" ? row.state : null;
      const dbLastError = sanitizeError(row?.last_error);
      let live = null;
      let liveError = null;
      if (userId) {
        const bridge = await fetchBridgeStatus(userId);
        if (bridge.ok) live = bridge.data;
        else liveError = bridge.error;
      } else {
        liveError = dbResult.ok ? "user not found in DB" : "DB unavailable";
      }
      if (!row && dbResult.ok) {
        warning(opts.verbose, warnings, `watched user not found in DB: ${username}`);
      }
      users.push({ username, userId, dbState, dbLastError, live, liveError });
      userSummaries.push({
        username,
        resolved: Boolean(userId),
        live: live?.state ?? null,
        db: dbState,
        connected: live ? live.connected : null,
        lastError: live?.last_error ?? dbLastError,
        lastErrorCode: live?.last_error_code ?? null,
        liveError,
      });
    }

    for (const u of users) {
      const liveState = u.live?.state ?? null;
      const liveCode = u.live?.last_error_code || null;
      const liveErr = u.live?.last_error || null;
      const dbErr = u.dbLastError || null;

      if (liveState === "error" || u.dbState === "error") {
        addWaEntry(obs, "whatsapp-logged-out", {
          user: u.username,
          simulated: false,
          liveState,
          dbState: u.dbState,
          code: liveCode || (u.dbState === "error" ? dbErr : null) || liveErr || null,
          lastError: liveErr || dbErr || null,
        });
      }
      if (liveState === "pairing" || (u.live == null && u.dbState === "pairing")) {
        addWaEntry(obs, "whatsapp-pairing", {
          user: u.username,
          simulated: false,
          liveState,
          dbState: u.dbState,
          code: liveCode,
          lastError: liveErr || dbErr || null,
        });
      }
      if (liveState === "disconnected") {
        addWaEntry(obs, "whatsapp-disconnected", {
          user: u.username,
          simulated: false,
          liveState,
          dbState: u.dbState,
          code: liveCode,
          lastError: liveErr || dbErr || null,
        });
      }
      if (
        u.live == null ||
        !["connected", "pairing", "disconnected", "error"].includes(liveState)
      ) {
        addWaEntry(obs, "whatsapp-status-unknown", {
          user: u.username,
          simulated: false,
          dbState: u.dbState,
          liveError: u.liveError || (liveState ? `state=${liveState}` : "unavailable"),
        });
      }
    }

    // --simulate forces an observation; normal grace/streak logic still runs.
    for (const id of WHATSAPP_CONDITIONS) {
      if (!opts.simulate.has(id) || obs.has(id)) continue;
      const first = users[0] || {};
      const username = first.username || WATCH_USERNAMES[0] || "simulated";
      addWaEntry(obs, id, {
        user: username,
        simulated: true,
        liveState: id === "whatsapp-logged-out" ? "error" : null,
        dbState: id === "whatsapp-disconnected" ? first.dbState ?? "connected" : first.dbState ?? null,
        code: id === "whatsapp-logged-out" ? "simulated" : null,
        lastError: null,
        liveError: id === "whatsapp-status-unknown" ? "simulated" : null,
      });
    }
    finalizeWaDetails(obs);

    // Recovery may only be asserted when every watched user's live status was
    // actually fetched this cycle; a DB outage or failed status call is not a fix.
    waReliable =
      dbResult.ok &&
      users.length === WATCH_USERNAMES.length &&
      users.every((u) => Boolean(u.userId) && u.live !== null);

    waSummary =
      users
        .map((u) => u.live?.state || "unknown")
        .join("+") || "unknown";
  }

  // Conditions evaluated this cycle: WhatsApp is left completely untouched when
  // stack liveness failed.
  const processedIds = liveStackOk ? CONDITION_ORDER : ["stack-down"];
  const actions = [];
  const remindMs = REMIND_SECONDS * 1000;

  for (const condId of processedIds) {
    const meta = CONDITIONS[condId];
    const observed = obs.has(condId);
    const o = obs.get(condId);
    const notify = notificationsEnabled(condId);

    if (observed) {
      const activeCond = state.conditions[condId];
      if (activeCond) {
        delete state.pending[condId];
        activeCond.detail = o.detail;
        const lastMs = activeCond.lastAlertAt ? Date.parse(activeCond.lastAlertAt) : NaN;
        const needInitial = !activeCond.alertCount || !activeCond.lastAlertAt;
        const needReminder =
          !needInitial && nowMs - (Number.isFinite(lastMs) ? lastMs : 0) >= remindMs;
        if ((needInitial || needReminder) && notify) {
          const type = needInitial ? "alert" : "reminder";
          const ordinal = (activeCond.alertCount || 0) + 1;
          actions.push({
            type,
            condId,
            title: meta.title,
            message: composeConditionMessage(condId, o, activeCond.since, nowMs),
            priority: meta.priority,
            tags: meta.tags,
            idempotencyKey: `${condId}:${Date.parse(activeCond.since) || nowMs}:${
              type === "alert" ? "a" : "r"
            }${ordinal}`,
          });
        }
      } else {
        if (!state.pending[condId]) state.pending[condId] = nowIso;
        const pendingTs = state.pending[condId];
        const pendingMs = Date.parse(pendingTs);
        const graceMs = graceSeconds(condId) * 1000;
        const elapsed = Number.isFinite(pendingMs) ? nowMs - pendingMs : graceMs;
        if (elapsed >= graceMs) {
          const since =
            condId === "stack-down" && state.stackFirstFailAt
              ? state.stackFirstFailAt
              : Number.isFinite(pendingMs)
                ? pendingTs
                : nowIso;
          delete state.pending[condId];
          state.conditions[condId] = {
            since,
            lastAlertAt: null,
            alertCount: 0,
            detail: o.detail,
          };
          if (notify) {
            actions.push({
              type: "alert",
              condId,
              title: meta.title,
              message: composeConditionMessage(condId, o, since, nowMs),
              priority: meta.priority,
              tags: meta.tags,
              idempotencyKey: `${condId}:${Date.parse(since) || nowMs}:a1`,
            });
          }
        }
      }
    } else {
      // An unobservable WhatsApp condition is not proof that it cleared: leave
      // pending/active state untouched until the live status can be checked.
      if (condId !== "stack-down" && !waReliable) continue;
      delete state.pending[condId];
      const activeCond = state.conditions[condId];
      if (activeCond) {
        if (activeCond.alertCount > 0 && notify) {
          actions.push({
            type: "recovery",
            condId,
            title: RECOVERY_TITLE,
            message: `Obnoveno: ${meta.recoveryLabel}.`,
            priority: RECOVERY_PRIORITY,
            tags: RECOVERY_TAGS,
            idempotencyKey: `recovery:${condId}:${Date.parse(activeCond.since) || nowMs}`,
          });
        } else {
          delete state.conditions[condId];
        }
      }
    }
  }

  // Execute notifications (or just plan them in dry-run).
  const notifications = [];
  const serverOkForInbox = isServerComponentOk(stackCheck);
  for (const action of actions) {
    let result;
    if (opts.dryRun) {
      result = {
        channels: { ntfy: "planned", mail: "planned", inbox: "planned" },
        errors: {},
        anyOk: true,
      };
    } else {
      const inboxAllowed =
        serverOkForInbox && !(action.type !== "recovery" && action.condId === "stack-down");
      result = await dispatchNotification(action, { inboxAllowed });
      if (!result.anyOk) {
        warning(
          opts.verbose,
          warnings,
          `notification failed on all channels: ${action.type} ${action.condId} (${Object.entries(
            result.errors,
          )
            .map(([k, v]) => `${k}:${v}`)
            .join(", ")})`,
        );
      }
    }
    applyActionResult(action, state, nowIso, opts.dryRun || result.anyOk);
    notifications.push({
      type: action.type,
      condId: action.condId,
      title: action.title,
      message: action.message,
      priority: action.priority,
      tags: action.tags,
      idempotencyKey: action.idempotencyKey,
      channels: result.channels,
      ...(Object.keys(result.errors).length ? { errors: result.errors } : {}),
    });
  }

  // Persist state only when something changed (dry-run never writes). A failed
  // write is fatal: without persisted state, alerts would re-fire every cycle.
  const changed = stateSnapshot(state) !== initialSnapshot || !stateResult.exists;
  if (changed) state.updatedAt = nowIso;
  if (!opts.dryRun && changed) {
    try {
      writeStateAtomic(statePath, state);
    } catch (error) {
      throw new Error(`state write failed: ${oneLine(error.message, 100)}`);
    }
  }

  // Summary line + log.
  const stackToken = stackCheck.ok ? "up" : "down";
  const waToken = liveStackOk ? waSummary : "skipped";
  let sentPart = "-";
  if (!opts.dryRun && notifications.length) sentPart = sentSummary(notifications);
  const extra = [];
  if (dbError) extra.push("db=err");
  const summaryLine = `ok stack=${stackToken} wa=${waToken} alerts=${notifications.length} sent=${sentPart}${
    extra.length ? ` ${extra.join(" ")}` : ""
  }`;

  const summary = {
    dryRun: Boolean(opts.dryRun),
    ok: true,
    time: nowIso,
    stack: {
      ok: stackCheck.ok,
      failed: stackCheck.failed,
      systemd: systemdState,
      failStreak: state.stackFailStreak,
      firstFailAt: state.stackFirstFailAt,
    },
    whatsapp: {
      skipped: !liveStackOk,
      users: userSummaries,
      dbError,
    },
    simulated: [...opts.simulate],
    observed: [...obs.keys()],
    pending: state.pending,
    conditions: state.conditions,
    alerts: notifications.length,
    notifications,
    summaryLine,
    warnings,
  };
  if (opts.dryRun) summary.stateAfter = state;

  if (opts.dryRun) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    if (warnings.length) {
      for (const w of warnings) console.error(`ppipac-watchdog: warn: ${w}`);
    }
    if (opts.verbose) console.error(JSON.stringify(summary, null, 2));
    console.log(summaryLine);
    appendLogSafe(paths.logPath, `${nowIso} ${summaryLine}`, opts.verbose);
  }
  return summary;
}

// ---------- test notification ----------

async function runTestNotify(opts, paths) {
  const text = opts.testText || "Test oznámení — watchdog je zapnutý.";
  const action = {
    type: "test",
    condId: "test",
    title: "ppipac watchdog: test",
    message: text,
    priority: 3,
    tags: ["test"],
    idempotencyKey: `test:${Date.now()}`,
  };
  if (opts.dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          title: action.title,
          message: action.message,
          channels: { ntfy: "planned", mail: "planned", inbox: "planned" },
          ok: true,
        },
        null,
        2,
      ),
    );
    return 0;
  }

  const serverOk = await checkServerHealth();
  const result = await dispatchNotification(action, { inboxAllowed: serverOk });
  const allFailed =
    result.channels.ntfy === "err" &&
    result.channels.mail === "err" &&
    result.channels.inbox !== "ok";
  const output = {
    title: action.title,
    message: action.message,
    channels: result.channels,
    ...(Object.keys(result.errors).length ? { errors: result.errors } : {}),
    ok: !allFailed,
  };
  console.log(JSON.stringify(output, null, 2));
  appendLogSafe(
    paths.logPath,
    `${iso()} test-notify alerts=1 sent=${sentSummary([{ channels: result.channels }])}`,
    opts.verbose,
  );
  return allFailed ? 1 : 0;
}

// ---------- main ----------

let parsedOpts;
try {
  parsedOpts = parseArgs(process.argv.slice(2));
} catch (error) {
  console.error(`ppipac-watchdog: ${error.message}`);
  process.exit(2);
}

const paths = resolvePaths(parsedOpts);

async function main() {
  if (parsedOpts.testNotify) {
    return runTestNotify(parsedOpts, paths);
  }
  if (parsedOpts.dryRun) {
    await runCycle(parsedOpts, paths);
    return 0;
  }
  if (parsedOpts.simulate.size && paths.statePath === resolve(defaultStatePath)) {
    console.error(
      "ppipac-watchdog: --simulate needs --dry-run or a test --state path (refusing to mutate live state/send fake alerts)",
    );
    return 2;
  }

  let lock = null;
  try {
    lock = acquireLock(paths.lockPath);
    if (!lock.acquired) {
      const skipLine = "skip lock-held";
      console.log(skipLine);
      appendLogSafe(paths.logPath, `${iso()} ${skipLine}`, parsedOpts.verbose);
      return 0;
    }
    await runCycle(parsedOpts, paths);
    return 0;
  } finally {
    if (lock?.acquired) releaseLock(paths.lockPath);
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === scriptPath;
if (isMain) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      const message = sanitizeError(error?.message || error) || "internal error";
      const line = `${iso()} error ${message}`;
      try {
        console.error(`ppipac-watchdog: ${message}`);
        if (parsedOpts?.verbose && error?.stack) console.error(error.stack);
        if (!parsedOpts?.dryRun) appendLogSafe(paths.logPath, line, Boolean(parsedOpts?.verbose));
      } catch {
        // last-resort error reporting
      }
      process.exitCode = 1;
    });
}
