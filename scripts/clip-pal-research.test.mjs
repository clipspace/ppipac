// Tests for admin-toggleable research agents in clip pal.
// Pure parser/selector/state/reply helpers plus the OpenCode API bridge with
// an injected fake api (no live OpenCode, no network, no real state file).

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  emptyResearchState,
  formatResearchReply,
  normalizeResearchState,
  parseAutomationListOutput,
  parseResearchAdminCommand,
  selectResearchAutomations,
} from "./lib/clip-pal-research.mjs";
import { canUseCoder } from "./lib/clip-pal-coder.mjs";
import {
  applyResearchAdminCommand,
  readResearchState,
  researchConfig,
  writeResearchState,
} from "./clip-pal-research.mjs";

const REPO = "/home/jachym/ai_slop/ppipac (clipspace remaster)";

test("parseResearchAdminCommand: Czech and English enable/disable/status", () => {
  const cases = [
    ["zapni research agenty", "enable"],
    ["Zapni research agenty!", "enable"],
    ["hele zapni research agenty prosím", "enable"],
    ["zapni mi research agenta", "enable"],
    ["zapnout research agenty", "enable"],
    ["zapínej research agenty", "enable"],
    ["enable research agents", "enable"],
    ["turn on research agents", "enable"],
    ["can you enable research agents", "enable"],
    ["můžeš mi zapnout research agenty?", "enable"],
    ["research agents on", "enable"],
    ["security watch on", "enable"],
    ["zapni security watch", "enable"],
    ["zapni bezpečnostní watch", "enable"],
    ["zapni denní research agent", "enable"],
    ["zapni agenty", "enable"],
    ["zapni research agenty atd", "enable"],
    ["vypni research agenty", "disable"],
    ["Vypni research agenty prosím", "disable"],
    ["vypnout research agenty", "disable"],
    ["vypínej research agenty", "disable"],
    ["disable research agents", "disable"],
    ["turn off research agents", "disable"],
    ["pause research agents", "disable"],
    ["pozastav research agenty", "disable"],
    ["research agents off", "disable"],
    ["vypni security watch", "disable"],
    ["stav research agentů", "status"],
    ["status research agents", "status"],
    ["jak jsou na tom research agenti?", "status"],
    ["jsou research agenti zapnutý?", "status"],
    ["research agents status", "status"],
    ["research agents on", "enable"],
  ];
  for (const [text, action] of cases) {
    const parsed = parseResearchAdminCommand(text);
    assert.deepEqual(parsed, { action, target: "research" }, JSON.stringify(text));
  }
});

test("parseResearchAdminCommand: ordinary chat and other targets stay out", () => {
  for (const text of [
    "",
    "   ",
    "ahoj",
    "jak se máš?",
    "proč jsou research agenti vypnuté?",
    "jak funguje security watch?",
    "research agenti jsou super",
    "o čem je security watch",
    "zapni coder",
    "zapni coder agenta",
    "vypni coding agenta",
    "zapni opencode",
    "zapni kotlin port",
    "zapni price alert",
    "zapni mi email",
    "zapni research agenty a oprav bug v appce",
    "vypni research agenty a pushni to",
    "najdi mi film",
    "hele jak jsou na tom ty úpravy?",
  ]) {
    assert.equal(parseResearchAdminCommand(text), null, JSON.stringify(text));
  }
});

test("canUseCoder allowlist: Jáchym, ocko and Daniel allowed, everyone else denied", () => {
  for (const user of ["jachymsolta", "ockotajny", "dandul"]) {
    assert.equal(canUseCoder(user), true, user);
    assert.equal(canUseCoder(user.toUpperCase()), true, `${user} case`);
  }
  for (const user of ["clippal", "someone", "owner", "admin", "", null, undefined]) {
    assert.equal(canUseCoder(user), false, String(user));
  }
});

test("selectResearchAutomations: repo research/security-watch automations only", () => {
  const list = [
    {
      id: "aut_research",
      name: "Daily social platforms update check (orchestrator)",
      directory: REPO,
      status: "active",
    },
    {
      id: "aut_watch",
      name: "Security watch",
      directory: `${REPO}/`,
      status: "paused",
    },
    {
      id: "aut_kotlin",
      name: "ppipac: port to Kotlin (cli)",
      directory: REPO,
      status: "paused",
    },
    {
      id: "aut_prices",
      name: "Denní výpis cen Nothing/CMF na e-mail (8:00)",
      directory: "/tmp",
      status: "active",
    },
    {
      id: "aut_other_repo",
      name: "Research other project",
      directory: "/home/jachym/ai_slop/other",
      status: "active",
    },
  ];
  const selected = selectResearchAutomations(list, { repoRoot: REPO });
  assert.deepEqual(
    selected.map((item) => item.id),
    ["aut_research", "aut_watch"],
  );

  const pinned = selectResearchAutomations(list, {
    repoRoot: REPO,
    ids: ["aut_prices"],
  });
  assert.deepEqual(
    pinned.map((item) => item.id),
    ["aut_prices"],
  );
});

test("parseAutomationListOutput: handles data envelope, raw array and errors", () => {
  const wrapped = parseAutomationListOutput(
    JSON.stringify({
      data: [
        {
          id: "aut_1",
          name: "Security watch",
          directory: REPO,
          status: "ACTIVE",
          nextDueAt: 123,
        },
      ],
    }),
  );
  assert.equal(wrapped.ok, true);
  assert.deepEqual(wrapped.automations, [
    {
      id: "aut_1",
      name: "Security watch",
      status: "active",
      directory: REPO,
      nextDueAt: 123,
      lastOutcome: null,
    },
  ]);

  const raw = parseAutomationListOutput(
    JSON.stringify([{ id: "aut_2", name: "Research", status: "paused" }]),
  );
  assert.equal(raw.ok, true);
  assert.equal(raw.automations[0].status, "paused");
  assert.equal(parseAutomationListOutput("not json").ok, false);
  assert.equal(parseAutomationListOutput("{}").ok, false);
});

test("state normalization and atomic 0600 persistence", () => {
  assert.deepEqual(normalizeResearchState(null), emptyResearchState());
  assert.deepEqual(normalizeResearchState({ enabled: "yes" }), {
    enabled: null,
    updatedAt: null,
    updatedBy: null,
    automations: [],
  });

  const dir = mkdtempSync(join(tmpdir(), "ppipac-research-state-"));
  try {
    const path = join(dir, "state.json");
    assert.deepEqual(readResearchState(path), emptyResearchState());
    const state = {
      enabled: true,
      updatedAt: "2026-12-28T12:00:00.000Z",
      updatedBy: "dandul",
      automations: [{ id: "aut_1", name: "Security watch", status: "active" }],
    };
    writeResearchState(path, state);
    assert.deepEqual(readResearchState(path), state);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.ok(readFileSync(path, "utf8").endsWith("\n"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function fakeOpencode(initial, { failGet = false, failPost = false } = {}) {
  let automations = initial.map((item) => ({ ...item }));
  const calls = [];
  const api = (method, path) => {
    calls.push(`${method} ${path}`);
    if (method === "GET" && path === "/api/experimental/automation") {
      if (failGet) return { ok: false, error: "opencode down" };
      return { ok: true, stdout: JSON.stringify({ data: automations }) };
    }
    const match = /^\/api\/experimental\/automation\/([^/]+)\/(pause|resume)$/.exec(path);
    if (method === "POST" && match) {
      if (failPost) return { ok: false, error: "pause failed" };
      const id = decodeURIComponent(match[1]);
      const status = match[2] === "resume" ? "active" : "paused";
      automations = automations.map((item) =>
        item.id === id ? { ...item, status } : item,
      );
      return { ok: true, stdout: JSON.stringify({ data: { id, status } }) };
    }
    return { ok: false, error: `unexpected ${method} ${path}` };
  };
  return { api, calls };
}

function withTempState(fn) {
  const dir = mkdtempSync(join(tmpdir(), "ppipac-research-test-"));
  const statePath = join(dir, "state.json");
  try {
    return fn({ statePath, dir });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("applyResearchAdminCommand: untrusted account is denied and nothing changes", () => {
  withTempState(({ statePath }) => {
    const fake = fakeOpencode([
      { id: "aut_1", name: "Security watch", directory: REPO, status: "paused" },
    ]);
    for (const username of ["clippal", "someone", "owner", "", null]) {
      const result = applyResearchAdminCommand({
        command: { action: "enable", target: "research" },
        username,
        actor: String(username),
        statePath,
        repoRoot: REPO,
        api: fake.api,
      });
      assert.equal(result.kind, "denied", String(username));
    }
    assert.deepEqual(fake.calls, []);
    assert.deepEqual(readResearchState(statePath), emptyResearchState());
  });
});

test("applyResearchAdminCommand: trusted account enables paused research automation", () => {
  withTempState(({ statePath }) => {
    const fake = fakeOpencode([
      {
        id: "aut_2b9d9ba6",
        name: "Daily social platforms update check (orchestrator)",
        directory: REPO,
        status: "paused",
      },
    ]);
    const logs = [];
    for (const username of ["jachymsolta", "ockotajny", "dandul"]) {
      assert.equal(canUseCoder(username), true);
    }
    const result = applyResearchAdminCommand({
      command: { action: "enable", target: "research" },
      username: "dandul",
      actor: "dandul",
      statePath,
      repoRoot: REPO,
      api: fake.api,
      log: (line) => logs.push(line),
      now: () => new Date("2026-12-28T12:00:00.000Z"),
    });
    assert.equal(result.kind, "toggled");
    assert.equal(result.enabled, true);
    assert.equal(result.changed, 1);
    assert.equal(result.automations[0].status, "active");
    assert.deepEqual(fake.calls, [
      "GET /api/experimental/automation",
      "POST /api/experimental/automation/aut_2b9d9ba6/resume",
      "GET /api/experimental/automation",
    ]);
    assert.deepEqual(readResearchState(statePath), {
      enabled: true,
      updatedAt: "2026-12-28T12:00:00.000Z",
      updatedBy: "dandul",
      automations: [
        {
          id: "aut_2b9d9ba6",
          name: "Daily social platforms update check (orchestrator)",
          status: "active",
        },
      ],
    });
    assert.match(formatResearchReply(result), /research agenty jsem zapnul/i);
    assert.ok(logs.some((line) => line.includes("enabled")));
    assert.ok(!logs.join("\n").includes("password"));
  });
});

test("applyResearchAdminCommand: admin disables active automation and is idempotent", () => {
  withTempState(({ statePath }) => {
    const fake = fakeOpencode([
      { id: "aut_watch", name: "Security watch", directory: REPO, status: "active" },
    ]);
    const first = applyResearchAdminCommand({
      command: { action: "disable", target: "research" },
      username: "dandul",
      actor: "dandul",
      statePath,
      repoRoot: REPO,
      api: fake.api,
      now: () => new Date("2026-12-28T12:01:00.000Z"),
    });
    assert.equal(first.kind, "toggled");
    assert.equal(first.enabled, false);
    assert.equal(first.changed, 1);
    assert.equal(first.automations[0].status, "paused");
    assert.ok(fake.calls.includes("POST /api/experimental/automation/aut_watch/pause"));

    const second = applyResearchAdminCommand({
      command: { action: "disable", target: "research" },
      username: "dandul",
      actor: "dandul",
      statePath,
      repoRoot: REPO,
      api: fake.api,
      now: () => new Date("2026-12-28T12:02:00.000Z"),
    });
    assert.equal(second.kind, "toggled");
    assert.equal(second.changed, 0);
    assert.match(formatResearchReply(second), /už jsou vypnuté/i);
  });
});

test("applyResearchAdminCommand: status reports live automations and audit state", () => {
  withTempState(({ statePath }) => {
    const fake = fakeOpencode([
      { id: "aut_watch", name: "Security watch", directory: REPO, status: "active" },
    ]);
    const result = applyResearchAdminCommand({
      command: { action: "status", target: "research" },
      username: "jachymsolta",
      actor: "jachymsolta",
      statePath,
      repoRoot: REPO,
      api: fake.api,
    });
    assert.equal(result.kind, "status");
    assert.equal(result.automations.length, 1);
    assert.deepEqual(fake.calls, ["GET /api/experimental/automation"]);
    const reply = formatResearchReply(
      { ...result, state: { ...result.state, updatedBy: "dandul" } },
    );
    assert.match(reply, /Research agenty: zapnuté/);
    assert.match(reply, /Security watch — zapnutá/);
    assert.match(reply, /Naposledy přepnul dandul/);
  });
});

test("applyResearchAdminCommand: missing automation and API failures are honest errors", () => {
  withTempState(({ statePath }) => {
    const none = fakeOpencode([
      { id: "aut_kotlin", name: "ppipac: port to Kotlin (cli)", directory: REPO, status: "paused" },
    ]);
    const missing = applyResearchAdminCommand({
      command: { action: "enable", target: "research" },
      username: "ockotajny",
      actor: "ockotajny",
      statePath,
      repoRoot: REPO,
      api: none.api,
    });
    assert.equal(missing.kind, "error");
    assert.match(formatResearchReply(missing), /nenašel žádnou research/i);
    assert.deepEqual(readResearchState(statePath), emptyResearchState());

    const down = fakeOpencode([], { failGet: true });
    const getError = applyResearchAdminCommand({
      command: { action: "enable", target: "research" },
      username: "ockotajny",
      actor: "ockotajny",
      statePath,
      repoRoot: REPO,
      api: down.api,
    });
    assert.equal(getError.kind, "error");
    assert.match(getError.message, /opencode down/);

    const failing = fakeOpencode(
      [{ id: "aut_watch", name: "Security watch", directory: REPO, status: "paused" }],
      { failPost: true },
    );
    const postError = applyResearchAdminCommand({
      command: { action: "enable", target: "research" },
      username: "ockotajny",
      actor: "ockotajny",
      statePath,
      repoRoot: REPO,
      api: failing.api,
    });
    assert.equal(postError.kind, "error");
    assert.match(postError.message, /pause failed/);
    assert.deepEqual(readResearchState(statePath), emptyResearchState());
  });
});

test("formatResearchReply: denial, status empty and Gen Z wording stay safe", () => {
  assert.match(formatResearchReply({ kind: "denied" }), /jen trusted\/admin/);
  assert.match(formatResearchReply({ kind: "denied" }, { genZ: true }), /no cap/);
  assert.match(
    formatResearchReply({ kind: "status", automations: [], state: emptyResearchState() }),
    /nenašel žádnou research/i,
  );
  assert.match(
    formatResearchReply(
      {
        kind: "toggled",
        enabled: true,
        changed: 1,
        automations: [{ id: "aut_1", name: "Security watch", status: "active" }],
      },
      { genZ: true },
    ),
    /Bet, brat — research agenty jsem zapnul/,
  );
});

test("researchConfig: state path and pinned automation ids from env/args", () => {
  const config = researchConfig(
    { researchState: "/tmp/custom-research.json" },
    {
      CLIP_PAL_OPENCODE_BIN: "/bin/opencode",
      CLIP_PAL_RESEARCH_AUTOMATION_IDS: "aut_1, aut_2 ,",
    },
  );
  assert.equal(config.statePath, "/tmp/custom-research.json");
  assert.equal(config.opencodeBin, "/bin/opencode");
  assert.deepEqual(config.automationIds, ["aut_1", "aut_2"]);

  const envConfig = researchConfig({}, {
    CLIP_PAL_RESEARCH_STATE: "/tmp/env-research.json",
    CLIP_PAL_OPENCODE_BIN: "/bin/opencode",
  });
  assert.equal(envConfig.statePath, "/tmp/env-research.json");
  assert.deepEqual(envConfig.automationIds, []);
});
