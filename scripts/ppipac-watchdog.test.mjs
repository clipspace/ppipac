// Integration tests for ppipac-watchdog notification muting.
// Runs the real script in --dry-run against a local stub stack and temp DB.

import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

const run = promisify(execFile);
const SCRIPT = join(import.meta.dirname, "ppipac-watchdog.mjs");

function startStack() {
  const server = createServer((req, res) => {
    if (req.url === "/api/v1/health" || req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
      return;
    }
    if (req.url === "/sessions/1/status") {
      if (req.headers["x-bridge-token"] !== "test-token") {
        res.writeHead(401);
        res.end();
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ state: "connected", connected: true }));
      return;
    }
    if (req.url === "/") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<html></html>");
      return;
    }
    res.writeHead(404);
    res.end();
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function makeFixtureDb(dir) {
  const dbPath = join(dir, "server.db");
  execFileSync("python3", [
    "-c",
    `
import sqlite3, sys
con = sqlite3.connect(sys.argv[1])
con.execute("create table users(id text primary key, username text)")
con.execute("create table whatsapp_status(user_id text primary key, state text, last_error text, updated_at text)")
con.execute("insert into users values('1','jachymsolta')")
con.execute("insert into whatsapp_status values('1','connected',null,'2026-12-28T00:00:00Z')")
con.commit()
con.close()
`,
    dbPath,
  ]);
  return dbPath;
}

function baseEnv(port, dbPath, dir, extra = {}) {
  const base = `http://127.0.0.1:${port}`;
  return {
    ...process.env,
    PORT: String(port),
    BRIDGE_PORT: String(port),
    BRIDGE_URL: base,
    BRIDGE_CHAT_URL: base,
    BRIDGE_META_URL: base,
    WEB_URL: base,
    BRIDGE_TOKEN: "test-token",
    AGENT_TOKEN: "",
    NTFY_URL: "",
    NTFY_TOPIC: "",
    NTFY_TOKEN: "",
    PPIPAC_WATCHDOG_DB: dbPath,
    PPIPAC_WATCHDOG_STATE: join(dir, "state.json"),
    PPIPAC_WATCHDOG_LOG: join(dir, "watchdog.log"),
    PPIPAC_WATCHDOG_GRACE_SECONDS: "0",
    PPIPAC_WATCHDOG_NOTIFY_WHATSAPP_DISCONNECTED: "",
    ...extra,
  };
}

async function dryRun(env, args) {
  const { stdout } = await run(process.execPath, [SCRIPT, "--dry-run", ...args], { env });
  return JSON.parse(stdout);
}

test("watchdog mutes routine whatsapp-disconnected alert and recovery", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ppipac-watchdog-test-"));
  const server = await startStack();
  t.after(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const port = server.address().port;
  const dbPath = makeFixtureDb(dir);
  const env = baseEnv(port, dbPath, dir);

  const alerted = await dryRun(env, ["--simulate", "whatsapp-disconnected"]);
  assert.ok(alerted.observed.includes("whatsapp-disconnected"));
  assert.equal(alerted.notifications.length, 0);
  assert.equal(alerted.alerts, 0);

  // A previously alerted condition that clears while muted must not send the
  // "zase funguje" recovery message either.
  writeFileSync(
    join(dir, "state.json"),
    JSON.stringify({
      version: 1,
      stackFailStreak: 0,
      stackFirstFailAt: null,
      pending: {},
      conditions: {
        "whatsapp-disconnected": {
          since: "2026-12-27T23:08:00.000Z",
          lastAlertAt: "2026-12-27T23:11:00.000Z",
          alertCount: 1,
          detail: "user=jachymsolta live=disconnected",
        },
      },
      updatedAt: "2026-12-27T23:11:00.000Z",
    }),
  );
  const cleared = await dryRun(env, []);
  assert.equal(cleared.notifications.length, 0);
  assert.equal(cleared.stateAfter.conditions["whatsapp-disconnected"], undefined);
});

test("watchdog still alerts on critical conditions and opt-in WA disconnect", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ppipac-watchdog-test-"));
  const server = await startStack();
  t.after(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const port = server.address().port;
  const dbPath = makeFixtureDb(dir);
  const env = baseEnv(port, dbPath, dir);

  const loggedOut = await dryRun(env, ["--simulate", "whatsapp-logged-out"]);
  assert.equal(loggedOut.notifications.length, 1);
  assert.equal(loggedOut.notifications[0].condId, "whatsapp-logged-out");
  assert.equal(loggedOut.notifications[0].type, "alert");

  const pairing = await dryRun(env, ["--simulate", "whatsapp-pairing"]);
  assert.equal(pairing.notifications.length, 1);
  assert.equal(pairing.notifications[0].condId, "whatsapp-pairing");

  const optIn = await dryRun(
    { ...env, PPIPAC_WATCHDOG_NOTIFY_WHATSAPP_DISCONNECTED: "1" },
    ["--simulate", "whatsapp-disconnected"],
  );
  assert.equal(optIn.notifications.length, 1);
  assert.equal(optIn.notifications[0].condId, "whatsapp-disconnected");
  assert.match(optIn.notifications[0].message, /WhatsApp session/);
});
