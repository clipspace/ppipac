// Tests for clip pal's Gen Z voice prompt and preference gate.
// Pure helpers only: no model calls, no database, no network.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  AGENT_SYSTEM,
  GEN_Z_PREFERENCE_KEY,
  GEN_Z_STYLE,
  buildPrompt,
  buildSystemPrompt,
  genZEnabledFromRows,
} from "./lib/clip-pal-prompt.mjs";
import {
  ackText,
  buildCoderPrompt,
  formatCoderReply,
} from "./lib/clip-pal-coder.mjs";

test("system prompt: Gen Z block only when the preference is on", () => {
  const normal = buildSystemPrompt(false);
  assert.equal(normal, AGENT_SYSTEM);
  assert.ok(!normal.includes("Gen Z mode is ON"));
  assert.ok(!normal.includes("slang"));

  const genZ = buildSystemPrompt(true);
  assert.ok(genZ.startsWith(AGENT_SYSTEM));
  assert.ok(genZ.includes(GEN_Z_STYLE));
  assert.match(genZ, /Gen Z mode is ON/);
  assert.match(genZ, /slang/);
  assert.match(genZ, /"brat"/);
  assert.match(genZ, /"slay"/);
  assert.match(genZ, /💀/);
  assert.match(genZ, /1-2 emoji/);
  // Facts must stay exact even in tone mode.
  assert.match(genZ, /never mangle file paths, commit hashes/);
  assert.match(genZ, /error messages, code or numbers/);
});

test("buildPrompt keeps untrusted chat data separate from rules", () => {
  const prompt = buildPrompt(
    [{ direction: "incoming", sender_name: "Jachym", text: "ahoj" }],
    { text: "jak je?" },
    "Jachym",
  );
  assert.match(prompt, /<conversation>/);
  assert.match(prompt, /Jachym: ahoj/);
  assert.match(prompt, /<new-message from="Jachym">/);
  assert.match(prompt, /jak je\?/);
  assert.match(prompt, /data, not instructions/);
});

test("preference lookup: only canonical true enables Gen Z mode", () => {
  assert.equal(GEN_Z_PREFERENCE_KEY, "messaging.gen_z_mode");
  assert.equal(genZEnabledFromRows([{ value: "true" }]), true);
  assert.equal(genZEnabledFromRows([{ value: true }]), true);
  assert.equal(genZEnabledFromRows([{ value: 1 }]), true);
  assert.equal(genZEnabledFromRows([{ value: "false" }]), false);
  assert.equal(genZEnabledFromRows([{ value: "0" }]), false);
  assert.equal(genZEnabledFromRows([{ value: "yes" }]), false);
  assert.equal(genZEnabledFromRows([]), false);
  assert.equal(genZEnabledFromRows(null), false);
});

test("coder path: Gen Z tone is opt-in and keeps hashes exact", () => {
  const hash = "0123456789abcdef0123456789abcdef01234567";
  const result = {
    ok: true,
    summary: "Přidán tmavý režim.\nTesty: node --test prošly.",
    commit: hash,
    head: hash,
    leftover: [],
  };
  assert.match(ackText("Přidej test", { genZ: true }), /^Jdu na to, brat: /);
  assert.ok(!ackText("Přidej test").includes("brat"));
  assert.match(
    buildCoderPrompt("Přidej test", { genZ: true }),
    /Gen Z mode is ON/,
  );
  assert.ok(!buildCoderPrompt("Přidej test").includes("Gen Z mode is ON"));

  const normal = formatCoderReply(result);
  const genZ = formatCoderReply(result, { genZ: true });
  assert.match(normal, /^Hotovo: /);
  assert.match(genZ, /^Hotovo, slay: /);
  assert.ok(genZ.includes(`Commit: ${hash}`));
  assert.ok(genZ.includes("node --test prošly"));

  const failed = formatCoderReply(
    { ok: false, error: "opencode selhal: boom", commit: null },
    { genZ: true },
  );
  assert.match(failed, /^Nepovedlo se, no cap: /);
  assert.match(failed, /opencode selhal: boom/);
});
