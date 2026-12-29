// Tests for scripts/lib/clip-pal-coder.mjs and the coder-mode guardrails.
// No model, no opencode, no network, no git mutations: pure helpers only.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ackText,
  buildCoderPrompt,
  canUseCoder,
  classifyMessage,
  cleanCoderOutput,
  coderUsers,
  formatCoderReply,
  opencodeArgs,
  routeMessage,
} from "./lib/clip-pal-coder.mjs";
import {
  coderConfig,
  opencodeFallbackBins,
  resolveOpencodeBin,
} from "./clip-pal-coder.mjs";

test("classifyMessage: greetings and questions stay chat", () => {
  for (const text of [
    "",
    "   ",
    "Ahoj",
    "ahoj!",
    "čau",
    "Díky",
    "ok",
    "Jak to funguje?",
    "Co to je",
    "Kde je ta funkce",
    "Můžeš mi to vysvětlit",
    "Proč to nefunguje?",
    "What is the status",
    "How does this work?",
    "Can you explain",
  ]) {
    assert.equal(classifyMessage(text), "chat", JSON.stringify(text));
  }
});

test("classifyMessage: complaints, bug reports and feature wishes stay chat", () => {
  for (const text of [
    "nemůžu ti se nahrát obrázek",
    "potřebuju typing indicator",
    "potřebuju aby jsi měl lepší profilovku",
    "potřebuju zapracovat na tvojí GenZ mluvě",
    "Nefunguje nahrávání obrázků",
    "Je tam bug v chatu",
    "Chtěl bych lepší profilovku",
    "Bylo by fajn přidat tmavý režim",
    "Profilovka je ošklivá",
    "To je mid, chce to lepší vibe",
    "Můžeš opravit tu chybu",
    "zkus to opravit",
    "opravdu?",
  ]) {
    assert.equal(classifyMessage(text), "chat", JSON.stringify(text));
  }
});

test("classifyMessage: explicit actionable coding tasks become coder jobs", () => {
  for (const text of [
    "Přidej tmavý režim",
    "Oprav tohle: tlačítko nejde zmáčknout",
    "Změň barvu pozadí na černou",
    "oprav v kódu nahrávání obrázků",
    "přidej do appky typing indicator",
    "commitni to na beta",
    "zbuilduj to",
    "deploy na server",
    "najdi v repu kde je avatar",
    "uprav soubor scripts/clip-pal-agent.mjs",
    "Prosím oprav chybu v přihlášení",
    "fix the typo in README",
    "implement the typing endpoint",
    "refactor the coder classifier",
    "add a test for the parser",
    "add typing indicator to the app",
    "smaž starý skript",
    "Přejmenuj to na něco lepšího",
  ]) {
    assert.equal(classifyMessage(text), "coder", JSON.stringify(text));
  }
});

test("classifyMessage: ambiguous verbs in ordinary chat stay chat", () => {
  for (const text of [
    "najdi mi film",
    "najdi mi dobrý film na večer",
    "napiš básničku",
    "napiš mi básničku o lásce",
    "zkontroluj mi účtenku",
    "zkontroluj mi účtenku prosím",
    "find me a movie",
    "write me a poem",
    "run mi kávu",
    "test jestli to chutná",
    "add more sugar",
    "check the weather",
    "zkontroluj mi účtenku",
    "najdi chybu v účtence",
    "napiš básničku o funkci",
    "find a testament",
    "write about apple",
    "napiš pozdrav babičce",
  ]) {
    assert.equal(classifyMessage(text), "chat", JSON.stringify(text));
  }
});

test("classifyMessage: ambiguous verbs become coder jobs with a code signal", () => {
  for (const text of [
    "napiš test pro parser",
    "napiš testy pro parser",
    "napiš README pro endpoint",
    "zkontroluj kód v repu",
    "najdi v kódu kde se to volá",
    "test the app",
    "add a test for the parser",
    "add typing indicator to the app",
    "find the avatar code in the repo",
    "write a test for the parser",
  ]) {
    assert.equal(classifyMessage(text), "coder", JSON.stringify(text));
  }
});

test("routeMessage: explicit coding caption routes to coder even with media", () => {
  const image = {
    mediaId: "m1",
    kind: "image",
    fileName: "shot.png",
    sizeBytes: 10,
    width: 100,
    height: 100,
  };
  assert.equal(routeMessage({ text: "oprav v kódu tohle", attachments: [image] }), "coder");
  assert.equal(routeMessage({ text: "najdi mi film", attachments: [image] }), "chat");
  assert.equal(routeMessage({ text: "", attachments: [image] }), "chat");
  assert.equal(
    routeMessage({ text: "oprav v kódu tohle" }, { coderEnabled: false }),
    "chat",
  );
  const prompt = buildCoderPrompt("oprav v kódu tohle", { attachments: [image] });
  assert.match(prompt, /oprav v kódu tohle/);
  assert.match(prompt, /CANNOT see or open/);
  assert.match(prompt, /Never claim you looked/);
  assert.match(prompt, /shot\.png/);
});

test("resolveOpencodeBin: env override, PATH, ~/.opencode/bin fallback", () => {
  const fake = (match) => (path) => path === match;
  assert.equal(
    resolveOpencodeBin(
      { CLIP_PAL_OPENCODE_BIN: "/x/opencode", PATH: "/fake/bin" },
      { isExecutable: fake("/fake/bin/opencode") },
    ),
    "/x/opencode",
  );
  assert.equal(
    resolveOpencodeBin(
      { PATH: "/fake/bin" },
      { isExecutable: fake("/fake/bin/opencode") },
    ),
    "/fake/bin/opencode",
  );
  assert.equal(
    resolveOpencodeBin(
      { PATH: "/nope", HOME: "/home/u" },
      { isExecutable: fake("/home/u/.opencode/bin/opencode") },
    ),
    "/home/u/.opencode/bin/opencode",
  );
  assert.equal(
    resolveOpencodeBin(
      { PATH: "/nope", HOME: "/home/u" },
      { isExecutable: () => false },
    ),
    "opencode",
  );
  assert.equal(
    coderConfig({}, { PATH: "", HOME: "/home/u", CLIP_PAL_CODER_TIMEOUT_MS: "1234" }).timeoutMs,
    1234,
  );
  assert.deepEqual(
    new Set(opencodeFallbackBins("/home/u/.opencode/bin/opencode", { PATH: "", HOME: "/home/u" })),
    new Set(["/home/u/.opencode/bin/opencode", "opencode"]),
  );
});

test("buildCoderPrompt: carries the request and repo ground rules", () => {
  const prompt = buildCoderPrompt("Přidej tmavý režim", { sender: "Jachym" });
  assert.match(prompt, /Přidej tmavý režim/);
  assert.match(prompt, /branch beta/);
  assert.match(prompt, /\.opencode\/skills\/\*\*/);
  assert.match(prompt, /deploy\/\.env/);
  assert.match(prompt, /agent-notify\.mjs/);
  assert.match(prompt, /git pull --rebase/);
  assert.match(prompt, /Do not release/);
  assert.match(prompt, /commit hash/);
  assert.match(prompt, /APK\/OTA/);
});

test("cleanCoderOutput: strips markdown/ANSI and bounds length", () => {
  const raw = "\u001b[32m## Hotovo\u001b[0m\n**Přidán** režim `dark`.\n- testy ok\n";
  const clean = cleanCoderOutput(raw);
  assert.equal(clean, "Hotovo\nPřidán režim dark.\ntesty ok");
  const long = cleanCoderOutput("x".repeat(200), 50);
  assert.equal(long.length, 50);
  assert.ok(long.endsWith("…"));
});

test("ackText: short plain restatement", () => {
  assert.equal(ackText("  Přidej   tmavý režim  "), "Jdu na to: Přidej tmavý režim");
  assert.ok(ackText("a".repeat(500)).length <= "Jdu na to: ".length + 181);
});

test("opencodeArgs: v2.6.3 flags, general agent, stdin-free invocation shape", () => {
  const args = opencodeArgs("PROMPT", { title: "clip pal: abc" });
  assert.deepEqual(args, [
    "run",
    "--standalone",
    "--agent",
    "general",
    "--auto",
    "--archived",
    "--title",
    "clip pal: abc",
    "PROMPT",
  ]);
  assert.ok(!args.includes("--dangerously-skip-permissions"));
  const withModel = opencodeArgs("PROMPT", { title: "t", model: "tokenrouter/x/y" });
  assert.ok(withModel.includes("--model"));
  assert.equal(withModel[withModel.indexOf("--model") + 1], "tokenrouter/x/y");
});

test("formatCoderReply: success includes summary and exact commit", () => {
  const hash = "0123456789abcdef0123456789abcdef01234567";
  const reply = formatCoderReply({
    ok: true,
    summary: "Přidán tmavý režim.\nTesty: node --test prošly.",
    commit: hash,
    head: hash,
    leftover: [],
  });
  assert.match(reply, /^Hotovo: /);
  assert.ok(reply.includes(`Commit: ${hash}`));
  assert.ok(!reply.includes("Pozor"));
});

test("formatCoderReply: timeout and failure are explicit, leftover reported", () => {
  const timedOut = formatCoderReply({
    timedOut: true,
    timeoutMs: 20 * 60_000,
    commit: null,
    leftover: ["scripts/x.mjs"],
  });
  assert.match(timedOut, /Zastavil jsem to/);
  assert.match(timedOut, /timeout/);
  assert.match(timedOut, /scripts\/x\.mjs/);

  const failed = formatCoderReply({
    ok: false,
    error: "opencode selhal: boom",
    commit: null,
    leftover: [],
  });
  assert.match(failed, /Nepovedlo se: opencode selhal: boom/);
});

test("runCoderJob: mock runner posts ack then final reply, no real opencode", async () => {
  const { spawnSync } = await import("node:child_process");
  const { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { runCoderJob } = await import("./clip-pal-coder.mjs");

  const dir = mkdtempSync(join(tmpdir(), "clip-pal-coder-"));
  const git = (args) =>
    spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status;
  try {
    assert.equal(git(["init", "-b", "beta"]), 0);
    assert.equal(git(["config", "user.email", "test@example.test"]), 0);
    assert.equal(git(["config", "user.name", "Test"]), 0);
    writeFileSync(join(dir, "README.md"), "test\n");
    assert.equal(git(["add", "README.md"]), 0);
    assert.equal(git(["commit", "-m", "init"]), 0);

    const calls = [];
    const post = async (text, key) => {
      calls.push({ text, key });
      return true;
    };
    const lockPath = join(dir, ".coder.lock");
    const logs = [];
    const ok = await runCoderJob({
      message: { rowid: 7, id: "m1", text: "Přidej tmavý režim", sender_name: "Jachym" },
      repoRoot: dir,
      options: { coderTimeoutMs: 5000, coderLockPath: lockPath },
      log: (line) => logs.push(line),
      post,
      runner: async ({ args, env }) => {
        assert.ok(args.includes("--auto"));
        assert.ok(args.includes("--agent"));
        assert.equal(args[args.indexOf("--agent") + 1], "general");
        assert.equal(args[args.length - 1].includes("Přidej tmavý režim"), true);
        assert.equal(env.AGENT_TOKEN, undefined);
        return { timedOut: false, code: 0, signal: null, stdout: "Změněno X.\nTesty ok.", stderr: "", error: null };
      },
    });
    assert.equal(ok, true);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].text, "Jdu na to: Přidej tmavý režim");
    assert.equal(calls[0].key, "ppipac:coder-ack:m1");
    assert.match(calls[1].text, /^Hotovo: Změněno X\./);
    assert.equal(calls[1].key, "ppipac:reply:m1");
    assert.ok(!existsSync(lockPath));
    assert.ok(!logs.join("\n").includes("Přidej tmavý režim"));

    // Failure path: opencode exit 1 becomes a plain failure reply.
    calls.length = 0;
    const failed = await runCoderJob({
      message: { rowid: 8, id: "m2", text: "Oprav to", sender_name: "Jachym" },
      repoRoot: dir,
      options: { coderTimeoutMs: 5000, coderLockPath: lockPath },
      log: () => {},
      post,
      runner: async () => ({ timedOut: false, code: 1, signal: null, stdout: "", stderr: "boom\n", error: null }),
    });
    assert.equal(failed, true);
    assert.match(calls[1].text, /^Nepovedlo se: opencode selhal: boom/);

    // ENOENT fallback: retry with the next candidate binary (mock runner).
    calls.length = 0;
    const tried = [];
    const recovered = await runCoderJob({
      message: { rowid: 9, id: "m3", text: "Oprav to", sender_name: "Jachym" },
      repoRoot: dir,
      options: { coderTimeoutMs: 5000, coderLockPath: lockPath },
      log: () => {},
      post,
      runner: async ({ bin }) => {
        tried.push(bin);
        if (tried.length === 1) {
          return { timedOut: false, code: null, signal: null, stdout: "", stderr: "", error: "spawn opencode ENOENT" };
        }
        return { timedOut: false, code: 0, signal: null, stdout: "Opraveno.", stderr: "", error: null };
      },
    });
    assert.equal(recovered, true);
    assert.equal(tried.length, 2);
    assert.notEqual(tried[0], tried[1]);
    assert.match(calls[1].text, /^Hotovo: Opraveno\./);

    // Reply POST failure: retry only delivery, never re-run the job; completion
    // (cursor) is persisted before the first reply attempt.
    calls.length = 0;
    const events = [];
    const cursorPath = join(dir, "cursor.json");
    writeFileSync(cursorPath, JSON.stringify({ rowid: 0, failed: {} }));
    let spawns = 0;
    let replyAttempts = 0;
    const flakyPost = async (text, key) => {
      events.push(`post:${key}`);
      if (key.startsWith("ppipac:reply:")) {
        replyAttempts += 1;
        return replyAttempts >= 3;
      }
      return true;
    };
    const retried = await runCoderJob({
      message: { rowid: 11, id: "m-retry", text: "Oprav v kódu X", sender_name: "Jachym" },
      repoRoot: dir,
      options: { coderTimeoutMs: 5000, coderLockPath: lockPath },
      log: () => {},
      post: flakyPost,
      postAttempts: 3,
      postRetryDelayMs: 0,
      onJobDone: () => {
        events.push("job-done");
        const cursor = JSON.parse(readFileSync(cursorPath, "utf8"));
        cursor.rowid = 11;
        delete cursor.failed["m-retry"];
        writeFileSync(cursorPath, JSON.stringify(cursor));
      },
      runner: async () => {
        spawns += 1;
        return { timedOut: false, code: 0, signal: null, stdout: "Hotovo.", stderr: "", error: null };
      },
    });
    assert.equal(retried, true);
    assert.equal(spawns, 1);
    assert.equal(replyAttempts, 3);
    assert.equal(JSON.parse(readFileSync(cursorPath, "utf8")).rowid, 11);
    assert.equal(
      events.filter((event) => event === "post:ppipac:reply:m-retry").length,
      3,
    );
    const doneIndex = events.indexOf("job-done");
    assert.ok(doneIndex >= 0);
    assert.ok(doneIndex < events.indexOf("post:ppipac:reply:m-retry"));

    // Even when every reply attempt fails, the job ran once and is considered
    // complete (cursor already persisted) instead of being re-executed.
    let spawns2 = 0;
    let attempts2 = 0;
    const exhausted = await runCoderJob({
      message: { rowid: 12, id: "m-dead", text: "Oprav v kódu Y", sender_name: "Jachym" },
      repoRoot: dir,
      options: { coderTimeoutMs: 5000, coderLockPath: lockPath },
      log: () => {},
      post: async (text, key) => {
        if (key.startsWith("ppipac:reply:")) attempts2 += 1;
        return false;
      },
      postAttempts: 2,
      postRetryDelayMs: 0,
      onJobDone: () => {
        const cursor = JSON.parse(readFileSync(cursorPath, "utf8"));
        cursor.rowid = 12;
        writeFileSync(cursorPath, JSON.stringify(cursor));
      },
      runner: async () => {
        spawns2 += 1;
        return { timedOut: false, code: 0, signal: null, stdout: "Hotovo.", stderr: "", error: null };
      },
    });
    assert.equal(exhausted, true);
    assert.equal(spawns2, 1);
    assert.equal(attempts2, 2);
    assert.equal(JSON.parse(readFileSync(cursorPath, "utf8")).rowid, 12);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("classifyMessage: code intent anywhere, trailing ok? and follow-ups become coder", () => {
  for (const text of [
    "Opava v kódu všechny tyhle věci co jsem poslal dneska ok?",
    "taky pošli agentovi",
    "a taky pošli agentovi",
    "a oprav to",
    "ještě přidej test pro parser",
    "oprav to",
    "oprav to ok?",
    "oprav to prosím",
    "fixni to",
    "fixni to dík",
    "v kódu oprav tlačítko",
    "uprav v repu tlačítko",
    "tohle oprav v kódu",
    "pošli to coderovi",
    "coder to má udělat",
    "Opava v kódu:\n- oprav přihlášení\n- přidej test\nok?",
  ]) {
    assert.equal(classifyMessage(text), "coder", JSON.stringify(text));
  }
});

test("classifyMessage: plain questions and chit-chat without code intent stay chat", () => {
  for (const text of [
    "ahoj",
    "ahoj!",
    "co je nového?",
    "jak to jde?",
    "jak se máš?",
    "mám v kódu chybu",
    "status ?",
  ]) {
    assert.equal(classifyMessage(text), "chat", JSON.stringify(text));
  }
});

test("routeMessage: multi-line pile and trailing ok? routes coder with full text intact", () => {
  const pile =
    "Opava v kódu všechny tyhle věci co jsem poslal dneska:\n" +
    "1) oprav přihlášení\n" +
    "2) přidej tmavý režim\n" +
    "ok?";
  const message = { text: pile };
  assert.equal(classifyMessage(pile), "coder");
  assert.equal(routeMessage(message), "coder");
  assert.equal(message.text, pile);
  const prompt = buildCoderPrompt(message.text);
  assert.ok(prompt.includes("oprav přihlášení"));
  assert.ok(prompt.includes("přidej tmavý režim"));
  assert.ok(!prompt.includes("opravdu"));
});

test("canUseCoder: only Jáchym, Ocko and Daniel may start agents", () => {
  const allowed = coderUsers({});
  assert.deepEqual(
    [...allowed].sort(),
    ["dandul", "jachymsolta", "ockotajny"],
  );
  for (const name of ["jachymsolta", "ockotajny", "dandul", "Dandul", "OckoTajny"]) {
    assert.equal(canUseCoder(name, allowed), true, name);
  }
  for (const name of ["clippal", "somebody", "dandul2", "", null, undefined]) {
    assert.equal(canUseCoder(name, allowed), false, String(name));
  }
});

test("coderUsers: env replaces the default and empty means nobody", () => {
  assert.deepEqual([...coderUsers({ CLIP_PAL_CODER_USERS: " Eva, jan " })], ["eva", "jan"]);
  assert.equal(canUseCoder("dandul", coderUsers({ CLIP_PAL_CODER_USERS: "" })), false);
});
