#!/usr/bin/env node
// Admin-only research-agent controls for clip pal.
//
// The daily research / security-watch agent is an OpenCode automation that
// posts a short Czech summary into the ppipac inbox. Owners (admins) can toggle
// it from their clip pal DM with explicit commands parsed in
// scripts/lib/clip-pal-research.mjs. This worker resolves the research
// automation(s) for this repo through `opencode api`, pauses/resumes them, and
// keeps a small audit state file (.run/clip-pal-research.json, 0600).
//
// `opencode api` talks to the already-running OpenCode service using its own
// local service credentials; no token is read, logged or passed in chat.
// Nothing here is called when the message is ordinary chat or a coder task.

import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  opencodeFallbackBins,
  resolveOpencodeBin,
} from "./clip-pal-coder.mjs";
import { canUseCoder } from "./lib/clip-pal-coder.mjs";
import {
  emptyResearchState,
  normalizeResearchState,
  parseAutomationListOutput,
  selectResearchAutomations,
} from "./lib/clip-pal-research.mjs";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

const SENSITIVE_ENV = /(TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|ACCESS_KEY|PRIVATE_KEY)/i;

function cleanEnv(env = process.env) {
  const out = {};
  for (const [key, value] of Object.entries(env)) {
    if (SENSITIVE_ENV.test(key)) continue;
    if (value !== undefined) out[key] = value;
  }
  out.TERM = "dumb";
  return out;
}

export function researchConfig(options = {}, env = process.env) {
  return {
    statePath:
      options.researchState ||
      env.CLIP_PAL_RESEARCH_STATE ||
      join(repoRoot, ".run/clip-pal-research.json"),
    opencodeBin: resolveOpencodeBin(env),
    automationIds: String(env.CLIP_PAL_RESEARCH_AUTOMATION_IDS || "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean),
    timeoutMs: 20_000,
  };
}

function errorText(result) {
  const raw = result?.stderr || result?.stdout || result?.error?.message || "";
  return String(raw)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

/**
 * Create a small `opencode api` client. Tests inject a fake api function;
 * production spawns the same binary coder mode uses, trying the known fallback
 * locations if the configured binary is missing.
 */
export function createOpencodeApi({
  bin = resolveOpencodeBin(process.env),
  env = process.env,
  timeoutMs = 20_000,
  spawnImpl = spawnSync,
  fallbackBins = opencodeFallbackBins(bin, env),
} = {}) {
  const candidates = [...new Set([bin, ...(fallbackBins || [])].filter(Boolean))];
  return function api(method, path) {
    let lastError = "";
    for (const candidate of candidates) {
      const result = spawnImpl(candidate, ["api", method, path], {
        encoding: "utf8",
        timeout: timeoutMs,
        env: cleanEnv(env),
      });
      if (result?.error) {
        lastError = result.error.message || String(result.error);
        if (/ENOENT/.test(lastError)) continue;
        return { ok: false, error: lastError };
      }
      if (result.status !== 0) {
        return {
          ok: false,
          error: errorText(result) || `opencode api exit ${result.status ?? "?"}`,
        };
      }
      return { ok: true, stdout: result.stdout || "" };
    }
    return { ok: false, error: lastError || "opencode binary not found" };
  };
}

export function readResearchState(statePath) {
  try {
    const raw = readFileSync(statePath, "utf8");
    return normalizeResearchState(JSON.parse(raw));
  } catch {
    return emptyResearchState();
  }
}

export function writeResearchState(statePath, state) {
  const normalized = normalizeResearchState(state);
  const payload = `${JSON.stringify(normalized, null, 2)}\n`;
  mkdirSync(dirname(statePath), { recursive: true });
  const tmp = `${statePath}.tmp`;
  writeFileSync(tmp, payload, { mode: 0o600 });
  renameSync(tmp, statePath);
}

export function listAutomations(api) {
  const response = api("GET", "/api/experimental/automation");
  if (!response.ok) return { ok: false, error: response.error };
  return parseAutomationListOutput(response.stdout);
}

function setAutomationStatus(api, id, enabled) {
  const action = enabled ? "resume" : "pause";
  const path = `/api/experimental/automation/${encodeURIComponent(id)}/${action}`;
  const response = api("POST", path);
  if (!response.ok) return { ok: false, error: response.error };
  return { ok: true };
}

/**
 * Apply one parsed admin command. Returns a result object for
 * formatResearchReply(); never throws for API/state failures.
 *
 * `api(method, path)` is injectable for tests. `now` is injectable too so the
 * state timestamp is deterministic in tests.
 */
export function applyResearchAdminCommand({
  command,
  username = "",
  actor = username || "unknown",
  statePath = join(repoRoot, ".run/clip-pal-research.json"),
  repoRoot: root = repoRoot,
  automationIds = [],
  opencodeBin,
  api,
  log = () => {},
  now = () => new Date(),
}) {
  if (!command || !command.action) return { kind: "error", message: "missing command" };
  if (!canUseCoder(username)) {
    log(`research admin: denied ${command.action} for ${actor}`);
    return { kind: "denied" };
  }

  const client =
    api ||
    createOpencodeApi({
      bin: opencodeBin,
      env: process.env,
    });
  const listed = listAutomations(client);
  if (!listed.ok) {
    return { kind: "error", message: `OpenCode API: ${listed.error || "list failed"}` };
  }
  const matched = selectResearchAutomations(listed.automations, {
    repoRoot: root,
    ids: automationIds,
  });

  if (command.action === "status") {
    return {
      kind: "status",
      automations: matched,
      state: readResearchState(statePath),
    };
  }

  const enabled = command.action === "enable";
  if (matched.length === 0) {
    return {
      kind: "error",
      message:
        "V OpenCode jsem nenašel žádnou research/security-watch automatizaci pro tenhle repo.",
    };
  }

  const targets = matched.filter((automation) =>
    enabled ? automation.status !== "active" : automation.status !== "paused",
  );
  const changedIds = [];
  const errors = [];
  for (const automation of targets) {
    const result = setAutomationStatus(client, automation.id, enabled);
    if (result.ok) {
      changedIds.push(automation.id);
    } else {
      errors.push(`${automation.name || automation.id}: ${result.error || "failed"}`);
    }
  }
  if (errors.length > 0) {
    log(
      `research admin: ${actor} ${command.action} failed for ` +
        `${errors.map((line) => line.slice(0, 120)).join("; ")}`,
    );
    return { kind: "error", message: errors.join("; ") };
  }

  // Re-read live status so the reply and audit state match reality.
  const refreshed = listAutomations(client);
  let automations;
  if (refreshed.ok) {
    automations = selectResearchAutomations(refreshed.automations, {
      repoRoot: root,
      ids: automationIds,
    });
  } else {
    automations = matched.map((automation) => ({
      ...automation,
      status: enabled ? "active" : "paused",
    }));
  }

  const state = {
    enabled,
    updatedAt: now().toISOString(),
    updatedBy: actor,
    automations: automations.map(({ id, name, status }) => ({ id, name, status })),
  };
  try {
    writeResearchState(statePath, state);
  } catch (error) {
    return {
      kind: "error",
      message: `přepnuto, ale stav se nepodařilo uložit: ${error.message}`,
    };
  }
  log(
    `research admin: ${actor} ${enabled ? "enabled" : "disabled"} ` +
      `${automations.map((item) => item.id).join(",") || "(none)"} ` +
      `(changed ${changedIds.length})`,
  );
  return {
    kind: "toggled",
    enabled,
    automations,
    state,
    changed: changedIds.length,
  };
}

function cli(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(
      "usage: node scripts/clip-pal-research.mjs --status\n" +
        "  --status reads the OpenCode research/security-watch automations (read-only).\n" +
        "  Admin toggles are sent from the clip pal DM by trusted accounts (same\n" +
        "  allowlist as coder mode): 'zapni research agenty' /\n" +
        "  'vypni research agenty' / 'stav research agentů'.\n" +
        "  Env: CLIP_PAL_RESEARCH_STATE, CLIP_PAL_RESEARCH_AUTOMATION_IDS,\n" +
        "       CLIP_PAL_OPENCODE_BIN.\n",
    );
    return;
  }
  if (!argv.includes("--status")) {
    process.stderr.write("clip-pal-research: use --status (or see --help)\n");
    process.exitCode = 2;
    return;
  }
  const config = researchConfig({}, process.env);
  const listed = listAutomations(createOpencodeApi({ bin: config.opencodeBin }));
  if (!listed.ok) {
    process.stderr.write(`clip-pal-research: ${listed.error}\n`);
    process.exitCode = 1;
    return;
  }
  const matched = selectResearchAutomations(listed.automations, {
    repoRoot,
    ids: config.automationIds,
  });
  const state = readResearchState(config.statePath);
  process.stdout.write(
    `${JSON.stringify(
      {
        statePath: config.statePath,
        matched: matched.map(({ id, name, status, directory }) => ({
          id,
          name,
          status,
          directory,
        })),
        state,
      },
      null,
      2,
    )}\n`,
  );
}

const invokedDirectly =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) cli(process.argv.slice(2));
