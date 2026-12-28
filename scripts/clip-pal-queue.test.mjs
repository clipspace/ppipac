// Claude Code jobs behind clip pal: routing, prompt, queue and restart safety.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { createCoderQueue, runCoderJob } from "./clip-pal-coder.mjs";
import {
  buildClaudePrompt,
  claudeArgs,
  classifyMessage,
  isUsageLimit,
} from "./lib/clip-pal-coder.mjs";
import { buildSystemPrompt } from "./lib/clip-pal-prompt.mjs";

const until = async (check) => {
  for (let i = 0; i < 400 && !check(); i += 1) await new Promise((r) => setTimeout(r, 5));
  assert.ok(check(), "condition was not reached");
};
const job = (id, text = "oprav to") => ({ message: { id, rowid: 1, text }, target: "jachymsolta" });
const tempDir = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "clip-queue-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test("classifyMessage: a mistyped fix command and a handover start a job", () => {
  for (const text of [
    "Opava v kódu všechny tyhle věci co jsem poslal dneska ok",
    "orpav v kódu ten feed",
    "taky pošli agentovi",
    "pošli to claudovi",
    "fixní to ať DANDUL není sad",
  ]) {
    assert.equal(classifyMessage(text), "coder", text);
  }
  for (const text of [
    "mám v kódu chybu",
    "status ?",
    "pošli mi vtip",
    "co dělá agent",
    "ty passkeys nefungují a ani to heslo nefunguje",
  ]) {
    assert.equal(classifyMessage(text), "chat", text);
  }
});

test("buildClaudePrompt: carries the conversation, images and safety rules", () => {
  const prompt = buildClaudePrompt("oprav v kódu všechno", {
    sender: "Jachym",
    context: [
      { direction: "incoming", sender_name: "Jachym", text: "passkeys nejdou", imagePaths: ["/x/a.jpeg"] },
      { direction: "outgoing", text: "jasný" },
    ],
  });
  assert.match(prompt, /Jachym: passkeys nejdou \[image: \/x\/a\.jpeg\]/);
  assert.match(prompt, /clip pal: jasný/);
  assert.match(prompt, /Do not push, deploy/);
  assert.match(prompt, /\/home\/jakub/);
});

test("claudeArgs: first run opens the session, a later run resumes it", () => {
  const first = claudeArgs("PROMPT", { sessionId: "abc", addDir: "/img" });
  assert.deepEqual(first.slice(0, 4), ["-p", "PROMPT", "--session-id", "abc"]);
  assert.ok(first.includes("/img"));
  assert.ok(!first.some((arg) => arg.includes("dangerously")));
  assert.match(first.at(-1), /Bash\(git push \*\)/);
  const again = claudeArgs("PROMPT", { sessionId: "abc", resume: true });
  assert.deepEqual(again.slice(2, 4), ["--resume", "abc"]);
});

test("isUsageLimit: only a failed run with the limit text counts", () => {
  const stdout = "You've hit your individual spend limit · your 5-hour limit resets 4:40pm";
  assert.equal(isUsageLimit({ code: 1, stdout }), true);
  assert.equal(isUsageLimit({ code: 0, stdout }), false);
  assert.equal(isUsageLimit({ code: 1, stdout: "boom" }), false);
});

test("queue: one job at a time, in order, and finished jobs leave the disk", async (t) => {
  const path = join(tempDir(t), "jobs.json");
  const order = [];
  let active = 0;
  const queue = createCoderQueue({
    path,
    run: async (entry) => {
      active += 1;
      assert.equal(active, 1);
      await new Promise((r) => setTimeout(r, 10));
      order.push(entry.message.id);
      active -= 1;
      return true;
    },
  });
  assert.equal(queue.add(job("a")), 1);
  assert.equal(queue.add(job("b")), 2);
  assert.equal(queue.add(job("a")), 1);
  void queue.pump();
  void queue.pump();
  await until(() => queue.status().length === 0);
  assert.deepEqual(order, ["a", "b"]);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), []);
});

test("queue: a job interrupted by a restart runs again", async (t) => {
  const path = join(tempDir(t), "jobs.json");
  const first = createCoderQueue({ path, run: () => new Promise(() => {}) });
  first.add(job("a"));
  void first.pump();
  assert.equal(first.status()[0].state, "running");
  const seen = [];
  const second = createCoderQueue({ path, run: async (entry) => seen.push(entry.message.id) });
  await second.pump();
  assert.deepEqual(seen, ["a"]);
});

test("queue: a used-up limit pauses the job, says so once, then continues", async (t) => {
  const outcomes = ["limited", "limited", true];
  let told = 0;
  const queue = createCoderQueue({
    path: join(tempDir(t), "jobs.json"),
    limitWaitMs: 20,
    onLimited: () => (told += 1),
    run: async () => outcomes.shift(),
  });
  queue.add(job("a"));
  void queue.pump();
  await until(() => queue.status()[0]?.state === "limited");
  await until(() => queue.status().length === 0);
  assert.equal(told, 1);
  assert.equal(outcomes.length, 0);
});

test("queue: a job that cannot start is retried, then dropped", async (t) => {
  let runs = 0;
  const queue = createCoderQueue({
    path: join(tempDir(t), "jobs.json"),
    retryWaitMs: 1,
    run: async () => {
      runs += 1;
      throw new Error("no");
    },
  });
  queue.add(job("a"));
  await queue.pump();
  assert.equal(runs, 3);
});

test("queue: a damaged file does not stop clip pal", (t) => {
  const path = join(tempDir(t), "jobs.json");
  writeFileSync(path, "{nope");
  assert.deepEqual(createCoderQueue({ path, run: async () => true }).status(), []);
});

test("runCoderJob: Claude engine skips the ack, reports limits and names Claude", async (t) => {
  const dir = tempDir(t);
  const posts = [];
  const calls = [];
  const base = {
    message: { id: "00000000-0000-4000-8000-000000000001", rowid: 7, text: "oprav v kódu x" },
    repoRoot: dir,
    options: { coderLockPath: join(dir, "lock"), coderTimeoutMs: 5000 },
    post: async (text) => posts.push(text),
    ack: false,
    claude: { bin: "/bin/claude", context: [], addDir: dir },
  };
  const run = (result) =>
    runCoderJob({ ...base, runner: async (args) => (calls.push(args), result) });
  assert.equal(await run({ code: 1, stdout: "You've hit your session limit", stderr: "" }), "limited");
  assert.equal(posts.length, 0);
  assert.equal(calls[0].bin, "/bin/claude");
  assert.equal(calls[0].env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS, "0");
  assert.equal(await run({ code: 1, stdout: "", stderr: "boom" }), true);
  assert.match(posts[0], /Claude selhal: boom/);
});

test("buildSystemPrompt: lists real jobs only for accounts with a coder", () => {
  const jobs = [{ text: "oprav feed", state: "running", minutes: 4 }];
  assert.match(buildSystemPrompt(true, { jobs }), /running for 4 min: "oprav feed"/);
  assert.match(buildSystemPrompt(false, { jobs: [] }), /none is running or waiting/);
  assert.doesNotMatch(buildSystemPrompt(false, { coderEnabled: false, jobs }), /oprav feed/);
});
