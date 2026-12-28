// Tests for clip pal's Gen Z voice prompt and preference gate.
// Pure helpers only: no model calls, no database, no network.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  AGENT_SYSTEM,
  GEN_Z_PREFERENCE_KEY,
  GEN_Z_STYLE,
  GEN_Z_STYLE_NO_CODER,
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
  assert.match(genZ, /EVERY reply/);
  assert.match(genZ, /at least one\s+slang phrase/i);
  assert.match(genZ, /"brat"/);
  assert.match(genZ, /"slay"/);
  assert.match(genZ, /"dáváš"/);
  assert.match(genZ, /"jsem cooked"/);
  assert.match(genZ, /💀/);
  assert.match(genZ, /1-2 emoji/);
  // Facts must stay exact even in tone mode.
  assert.match(genZ, /never mangle file paths, commit hashes/);
  assert.match(genZ, /error messages, code or numbers/);
  // Honesty: coder mode exists, so never deny all tools.
  assert.ok(!normal.includes("no tools"));
  assert.match(normal, /opencode/);
  assert.match(normal, /can start[\s\S]*coding tasks/);
});

test("system prompt: coder capability is only promised when coder is enabled", () => {
  const enabled = buildSystemPrompt(false, { coderEnabled: true });
  assert.match(enabled, /opencode/);
  assert.match(enabled, /can start[\s\S]*coding tasks/);
  const disabled = buildSystemPrompt(false, { coderEnabled: false });
  assert.ok(!/opencode/i.test(disabled));
  assert.ok(!/can start[\s\S]*coding/i.test(disabled));
  assert.match(disabled, /agents are not available in this chat/i);
  assert.equal(buildSystemPrompt(false), enabled);

  const disabledGenZ = buildSystemPrompt(true, { coderEnabled: false });
  assert.match(disabledGenZ, /Gen Z mode is ON/);
  assert.ok(!/opencode/i.test(disabledGenZ));
  assert.ok(!/\bcoder\b/i.test(disabledGenZ));
  assert.ok(!/commit je/i.test(disabledGenZ));

  const normalTailDisabled = buildPrompt(
    [],
    { text: "oprav to" },
    "Jachym",
    { coderEnabled: false },
  );
  assert.ok(!/start app coding tasks/i.test(normalTailDisabled));
  assert.match(normalTailDisabled, /not available to this\s+account/i);
});

test("Gen Z examples stay positive and never contradict the no-tools rule", () => {
  assert.ok(!/nemám\s+tooly|nemám\s+nástroje/i.test(GEN_Z_STYLE));
  assert.ok(!/nemám\s+tooly|nemám\s+nástroje/i.test(GEN_Z_STYLE_NO_CODER));
  assert.match(GEN_Z_STYLE, /V chatu ti poradím/);
  assert.match(GEN_Z_STYLE, /oprav v kódu/);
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
  assert.ok(!prompt.includes("Gen Z mode is ON"));
});

test("buildPrompt: Gen Z tail reinforces slang tone only when enabled", () => {
  const context = [{ direction: "incoming", sender_name: "Jachym", text: "čau" }];
  const message = { text: "jak se máš?" };
  const normal = buildPrompt(context, message, "Jachym");
  const genZ = buildPrompt(context, message, "Jachym", { genZ: true });
  assert.match(normal, /friendly, direct and\s+helpful/);
  assert.ok(!normal.includes("slang"));
  assert.match(genZ, /Gen Z mode is ON/);
  assert.match(genZ, /Gen Z slang/);
  assert.match(genZ, /brat/);
  assert.match(genZ, /1-2 emoji/);
  assert.match(genZ, /never invent success/);
  assert.ok(genZ.includes("</new-message>"));
});

test("buildPrompt: image attachment with text-only fallback is honest and keeps Gen Z", () => {
  const attachment = {
    mediaId: "m1",
    kind: "image",
    mimeType: "image/jpeg",
    fileName: "fotka.jpg",
    sizeBytes: 2048,
    width: 800,
    height: 600,
    status: "ok",
    // Resolved OK, but the text-only fallback prompt has canSeeImages=false.
    sentToModel: true,
  };
  const prompt = buildPrompt(
    [
      {
        direction: "incoming",
        sender_name: "Jachym",
        text: "",
        attachments: [attachment],
      },
    ],
    { text: "co je na tom?", attachments: [attachment] },
    "Jachym",
    { genZ: true, canSeeImages: false },
  );
  assert.match(prompt, /Jachym: \[image: "fotka\.jpg"/);
  assert.match(prompt, /co je na tom\?/);
  assert.match(prompt, /CANNOT see its pixels/);
  assert.match(prompt, /Do NOT guess/);
  assert.match(prompt, /cannot see its pixels right now/);
  assert.match(prompt, /Gen Z mode is ON/);
  assert.match(prompt, /never invent/);
  assert.ok(!prompt.includes("included in this request as pixels"));
});

test("buildPrompt: visible image wording only when pixels were actually attached", () => {
  const attachment = {
    mediaId: "m1",
    kind: "image",
    fileName: "fotka.png",
    sizeBytes: 1024,
    width: 10,
    height: 20,
    status: "ok",
    sentToModel: true,
  };
  const vision = buildPrompt(
    [],
    { text: "", attachments: [attachment] },
    "Jachym",
    { canSeeImages: true },
  );
  assert.match(vision, /<new-message from="Jachym">\n\[image: "fotka\.png"/);
  assert.match(vision, /included in this request as pixels/);
  assert.ok(!vision.includes("text-only fallback"));

  const missing = buildPrompt(
    [],
    { text: "", attachments: [{ ...attachment, status: "missing", sentToModel: false }] },
    "Jachym",
    { canSeeImages: true },
  );
  assert.match(missing, /file unavailable/);
  assert.match(missing, /CANNOT see its pixels/);
});

test("buildPrompt: video/audio/file metadata is acknowledged without pretending to watch it", () => {
  const prompt = buildPrompt(
    [],
    {
      text: "",
      attachments: [
        {
          mediaId: "v1",
          kind: "video",
          fileName: "clip.mp4",
          sizeBytes: 1024 * 1024,
          status: "metadata",
          sentToModel: false,
        },
      ],
    },
    "Jachym",
  );
  assert.match(prompt, /\[video: "clip\.mp4"/);
  assert.match(prompt, /cannot watch or listen/);
  assert.match(prompt, /Do not[\s\S]*invent what it contains/);
  assert.ok(!prompt.includes("included in this request as pixels"));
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
  assert.match(ackText("Přidej test", { genZ: true }), /^Bet, brat, jdu na to — no cap: /);
  assert.ok(!ackText("Přidej test").includes("brat"));
  assert.match(buildCoderPrompt("Přidej test", { genZ: true }), /Gen Z mode is ON/);
  assert.match(buildCoderPrompt("Přidej test", { genZ: true }), /dáváš/);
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
  assert.match(failed, /real error/);

  const timedOut = formatCoderReply(
    { timedOut: true, timeoutMs: 600000, commit: null },
    { genZ: true },
  );
  assert.match(timedOut, /Zastavil jsem to, fr:/);
  assert.match(timedOut, /timeout/);
  assert.match(timedOut, /no cap/);
});
