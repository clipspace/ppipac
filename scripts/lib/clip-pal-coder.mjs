// Pure helpers for clip pal's code-change mode.
//
// Message rule (explicit, so it can be tested and predicted):
//   A message is a code-change request ("coder") ONLY when it is an explicit,
//   actionable coding task. Unambiguous imperative verbs (oprav, přidej, změň,
//   uprav, smaž, přejmenuj, commitni, zbuilduj, refaktoruj, deploy… English
//   fix / implement / refactor / commit / deploy…) start a job on their own,
//   and so do follow-ups that start with "a…", "a taky…" or "ještě…" before
//   the imperative.
//   Ambiguous verbs that also begin ordinary chat (najdi, napiš, zkontroluj,
//   test, run, find, add, write…) need a second code signal in the same
//   message: repo, app, ppipac, kód, soubor, commit, build, opencode, deploy,
//   README, test, branch, endpoint, … ("najdi mi film" stays chat;
//   "najdi v repu kde je avatar" is a coder job).
//   Explicit code intent anywhere in a message ("v kódu", "v repu", "coder",
//   "fixni", "pošli agentovi", a mistyped "Opava v kódu…" + handover) starts a
//   job even when the request is multi-line or ends with "ok?", "?", "prosím"
//   or "dík". A plain bug report such as "mám v kódu chybu" has no action and
//   stays chat.
//   Everything else goes to the normal chat model:
//     - empty messages, greetings / thanks / short acknowledgements,
//     - questions without a code task (ends with "?" or starts with a question
//       word),
//     - complaints, bug reports, feature wishes and feelings ("nemůžu ti se
//       nahrát obrázek", "potřebuju typing indicator", "chybí mi…", "je tam
//       bug", "chtěl bych…", "bylo by fajn…", "to je ošklivé").
//   A user complaining about a bug gets a chat reply; only a clear task such
//   as "oprav v kódu…" starts a job.
//
// Nothing here spawns a process or calls a model; see scripts/clip-pal-coder.mjs
// for the worker.

import { describeAttachment } from "./clip-pal-media.mjs";

/** Strip ANSI colours a headless run may still emit. */
export function plain(text) {
  // eslint-disable-next-line no-control-regex
  return String(text ?? "").replace(/\u001b\[[0-9;]*[A-Za-z]/g, "");
}

function clip(text, limit) {
  const value = String(text ?? "");
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

/** Lowercase, diacritics-free form so regexes stay readable and predictable. */
function fold(text) {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

const GREETING_RE =
  /^(ahoj|čau|cau|nazdar|zdar|dobrý den|dobry den|děkuji|děkuju|dekuji|diky|díky|thx|thanks|ok|okay|ok1|ano|ne|jo|njo|hmm+|test)[\s!.,]*$/i;

// Words that start a question rather than a change request. Imperative verbs
// ("přidej", "oprav", "změň") are deliberately not in this list.
const QUESTION_START_RE =
  /^(co|jak|jaky|jaka|jake|jakym|proc|kde|kdy|kdo|kolik|ci|jestli|zda|muzes|muze|muzu|muzeme|je|jsou|byl|byla|bylo|bude|budou|mas|mate|chces|vis|what|how|why|who|when|where|which|can|could|do|does|did|is|are|will|would|should|may|have|has)\b/;

// A limited list of polite/filler lead-ins before a real imperative command.
// "a taky …" / "ještě …" are follow-ups to an earlier request, so they keep
// the imperative that follows them.
const LEAD_IN_RE =
  /^(hele|poslechni|prosim|please|zkus|zkusme|ok|okay|jo|no|ted|teda|tak|a|taky|jeste|hmm+|btw)[\s,:;-]+/;

// Imperative coding actions that already imply repo/app work (folded, no
// diacritics). Complaints and feature wishes never reach this list.
const STRONG_ACTION_START_RE =
  /^(oprav|opravit|sprav|spravit|fix|fixni|fixnout|pridej|pridat|pridejmi|zmen|zmenit|uprav|upravit|smaz|smazat|prejmenuj|prejmenovat|vytvor|vytvorit|udelej|udeleat|implementuj|implementovat|refaktoruj|refaktorovat|commitni|commitnout|commit|pushni|pushnout|push|nasad|nasadit|deployni|deployovat|deploy|zbuilduj|zbuildit|buildni|build|sestav|sestavit|odstran|odstranit|presun|presunout|prepis|prepsat|zprovozni|zprovoznit|dopln|doplnit|zapracuj|zapracovat|implement|refactor|remove|delete|rename|create|update|change|modify|rewrite|replace|drop|edit)\b/;

// The same imperative verbs, found anywhere in the message. Only used together
// with an explicit code location ("v kódu tohle oprav"), so ordinary wishes
// and bug reports cannot trigger it.
const STRONG_ACTION_WORD_RE = new RegExp(
  STRONG_ACTION_START_RE.source.replace(/^\^/, ""),
);

// Verbs that are also common in ordinary chat ("najdi mi film", "napiš
// básničku", "zkontroluj mi účtenku"). They only start a coder job when the
// message also carries a clear code signal below.
const AMBIGUOUS_ACTION_START_RE =
  /^(najdi|najit|hledej|hledat|prohledej|prohledat|napis|napsat|zkontroluj|zkontrolovat|otestuj|otestovat|testuj|test|run|find|search|check|add|write)\b/;

// A second signal that the ambiguous verb is about this repo/app and not
// ordinary chat. Folded (diacritics-free), word-bounded so "kávu" or
// "básničku" never match.
const CODE_SIGNAL_RE =
  /\b(?:rep(?:o|u|a|em|ozitari\w*)|app(?:ka|ky|ku|ce|kou|ek|s)?|apk(?:a|y|u|ou|em)?|aplikac\w*|ppipac|kod\w*|soubor\w*|commit\w*|build\w*|opencode|deploy\w*|readme|test(?:y|u|em|ov\w*|ovat|uj|ing|s|er\w*)?|branch|beta|worktree\w*|git\w*|script\w*|skript\w*|endpoint\w*|backend\w*|frontend\w*|api|npm|node\w*|mjs|tsx?|typecheck|ui)\b/;

// "Opava v kódu všechny tyhle věci" is a mistyped command, not chat, and
// "taky pošli agentovi" hands over whatever was said just before.
const HANDOVER_RE =
  /^(?:to |tohle |taky |i |vsechno )*(posli|predej|dej|zadej)\b.{0,60}\b(agent(?:ovi|um)|coder(?:ovi)?|claud(?:ovi|e))\b/;

// Explicit code intent that is unambiguous anywhere in the message. Broad
// chat words like "test" or "app" are deliberately left to CODE_SIGNAL_RE so
// "test jestli to chutná" stays chat.
const EXPLICIT_CODE_RE =
  /\b(?:kodu|kode|repu|repo|repozitari|ppipac|opencode|coder(?:ovi|a|u|em)?|readme|endpoint\w*|backend\w*|frontend\w*|script\w*|skript\w*|branch|worktree\w*|typecheck|mjs|tsx?)\b/;

// Imperative verbs that are unmistakably a command even in the middle of a
// sentence ("to je potřeba fixni hned"). Soft wishes ("bylo by fajn přidat…")
// and "zkus to opravit" are not in this list.
const ANYWHERE_ACTION_RE =
  /\b(?:fixni|fixnout|commitni|commitnout|pushni|pushnout|deployni|deployovat|zbuilduj|zbuildit|refaktoruj|refaktorovat|implementuj|implementovat)\b/;

// Strip trailing question marks, punctuation and polite fillers ("ok?",
// "prosím", "dík") before checking the request. The original text is never
// modified or truncated for the job itself.
function stripTail(text) {
  let value = String(text ?? "");
  for (;;) {
    const next = value
      .replace(/[\s?!.,;:]+$/, "")
      .replace(
        /\s+(?:ok|okay|ok1|prosim|prosimu|diky|dik|dekuji|dekuju|thanks|thank you|thx|please|pls)\b[\s?!.,;:]*$/,
        "",
      )
      .trim();
    if (next === value) return value.trim();
    value = next;
  }
}

function stripLead(item) {
  let lead = String(item ?? "").replace(/^[\s,.:;?!\-–—*•]+/, "");
  lead = lead.replace(/^(?:\d+[.)]|\[\d+\])\s*/, "").trim();
  for (let i = 0; i < 4; i += 1) {
    const next = lead.replace(LEAD_IN_RE, "").trim();
    if (next === lead) break;
    lead = next;
  }
  return lead;
}

function messageItems(folded) {
  const items = [];
  for (const line of String(folded ?? "").split(/\r?\n+/)) {
    const trimmed = line.trim();
    if (trimmed) items.push(trimmed);
  }
  return items.length ? items : [""];
}

/** Is `word` "oprav" with at most two letters missing, added or swapped? */
function looksLikeOprav(word) {
  const target = "oprav";
  let row = Array.from({ length: target.length + 1 }, (_, i) => i);
  for (let i = 1; i <= word.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= target.length; j += 1) {
      next[j] = Math.min(
        row[j] + 1,
        next[j - 1] + 1,
        row[j - 1] + (word[i - 1] === target[j - 1] ? 0 : 1),
      );
    }
    row = next;
  }
  return row[target.length] <= 2;
}

function isMistypedFix(lead) {
  const match = /^([a-z]+) v kodu\b/.exec(lead);
  return Boolean(match) && looksLikeOprav(match[1]);
}

export const DEFAULT_CODER_USERS = ["jachymsolta", "ockotajny", "dandul"];

/**
 * Accounts that may start agent jobs. `CLIP_PAL_CODER_USERS` (comma separated
 * usernames) replaces the default; an empty value allows nobody.
 */
export function coderUsers(env = process.env) {
  const raw = env.CLIP_PAL_CODER_USERS;
  const names = raw === undefined ? DEFAULT_CODER_USERS : raw.split(",");
  return new Set(names.map((name) => name.trim().toLowerCase()).filter(Boolean));
}

/**
 * May this account start agent jobs? `username` must come from the server's
 * users table, never from a display name. Unknown senders are refused.
 */
export function canUseCoder(username, allowed = coderUsers()) {
  return typeof username === "string" && allowed.has(username.toLowerCase());
}

/**
 * Where one incoming message should go: "coder" or "chat". Media attachments
 * never force chat by themselves: an explicit coding caption ("oprav v kódu
 * tohle") still routes to the coder worker; a media-only message or a chat
 * caption stays chat.
 */
export function routeMessage(message, { coderEnabled = true } = {}) {
  if (!coderEnabled) return "chat";
  const text = typeof message === "string" ? message : message?.text;
  return classifyMessage(text) === "coder" ? "coder" : "chat";
}

/**
 * Classify one incoming clip pal message: "coder" or "chat".
 * The rule is documented at the top of this file.
 */
export function classifyMessage(text) {
  const value = String(text ?? "").trim();
  if (!value) return "chat";
  if (GREETING_RE.test(value)) return "chat";
  const folded = fold(value);
  const core = stripTail(folded);
  if (!core || GREETING_RE.test(core)) return "chat";
  const items = messageItems(core);
  const leads = items.map(stripLead).filter(Boolean);
  const hasExplicitCode = EXPLICIT_CODE_RE.test(core);
  const hasCoderWord = /\bcoder(?:ovi|a|u|em)?\b/.test(core);
  const hasHandover = leads.some((lead) => HANDOVER_RE.test(lead));
  const hasStrongStart = leads.some(
    (lead) =>
      STRONG_ACTION_START_RE.test(lead) ||
      isMistypedFix(lead) ||
      HANDOVER_RE.test(lead),
  );
  const hasAnywhereAction =
    ANYWHERE_ACTION_RE.test(core) ||
    (hasExplicitCode && STRONG_ACTION_WORD_RE.test(core));
  const hasAmbiguousTask = leads.some((lead) => {
    if (!AMBIGUOUS_ACTION_START_RE.test(lead)) return false;
    // Check the rest of the item so the ambiguous verb itself ("test",
    // "run", "find") cannot double as its own code signal.
    const rest = lead.replace(AMBIGUOUS_ACTION_START_RE, "").trim();
    return CODE_SIGNAL_RE.test(rest);
  });
  if (
    hasStrongStart ||
    hasAnywhereAction ||
    hasHandover ||
    hasCoderWord
  ) {
    return "coder";
  }
  if (hasAmbiguousTask) return "coder";
  // Plain questions, chit-chat and complaints without code intent stay chat.
  const firstLead = leads[0] || "";
  if (folded.endsWith("?") || QUESTION_START_RE.test(firstLead)) return "chat";
  return "chat";
}

/** Comma / newline separated list of active files owned by other agents. */
export const OTHER_AGENTS = [
  "apps/mobile/app.json",
  "components/tab-swipe.tsx",
  "lib/tab-swipe.ts",
  "app/(app)/_layout.tsx",
  "components/message-row.tsx",
  "components/ui/zoomable-image.tsx",
  "components/avatar-viewer.tsx",
  "components/media-view.tsx",
  "app/(app)/chat/[id].tsx",
];

/**
 * Instruction sent to a non-interactive opencode session.
 * Jachym's chat text is the change request; the rest is fixed repo context.
 */
export function buildCoderPrompt(
  message,
  { sender = "user", genZ = false, attachments = [] } = {},
) {
  const request = clip(String(message ?? "").trim(), 4000);
  const mediaNotes = (Array.isArray(attachments) ? attachments : [])
    .map(describeAttachment)
    .filter(Boolean);
  return [
    `You are working in the ppipac repo (clip pal coder mode), branch beta.`,
    `This is a change request from ${clip(sender, 80)} sent through the clip pal chat.`,
    `Implement it now, end to end, without asking unless truly blocked.`,
    ``,
    `Request:`,
    `<<<`,
    request,
    `>>>`,
    ...(mediaNotes.length
      ? [
          ``,
          `The message also has media attachments that you CANNOT see or open here:`,
          `  ${mediaNotes.join(" ")}`,
          `Use only the text caption above. Never claim you looked at the image or media.`,
        ]
      : []),
    ``,
    `Repo rules:`,
    `- Stay on branch beta. Navigate with the \`pp\` function (never \`cd\` to the long absolute path).`,
    `- Read AGENTS.md first and follow it: delegate when a rule says so, no secrets in commits or logs.`,
    `- Do not touch .opencode/skills/** at all.`,
    `- Never commit deploy/.env or any token/key/password; it stays 0600.`,
    `- Work in the current checkout. Do not create extra worktrees.`,
    `- Other agents may be editing these files; avoid them unless the request requires a change there:`,
    ...OTHER_AGENTS.map((file) => `  ${file}`),
    `- Run the relevant checks (at least \`node --check\` for edited .mjs files; use node --test for scripts, npm run typecheck / workspace tests where relevant).`,
    `- Commit your changes on beta with a clear message, run \`git pull --rebase\` before pushing, then push to origin beta.`,
    `- Do not release, bump versionCode, bump app.json or ship APK/OTA. Jachym ships mobile releases.`,
    `- Only if you are genuinely blocked on a decision/credential/destructive step, send one short question with a recommendation:`,
    `  node scripts/agent-notify.mjs "Otázka: ... + doporučená varianta"`,
    `  and stop. Never ask routine progress questions.`,
    ``,
    `Final answer (plain text, Czech, short, no markdown):`,
    `- what changed and where (files, 1-2 lines),`,
    `- tests/checks run and their result,`,
    `- exact commit hash,`,
    `- whether an APK/OTA is needed and who ships it.`,
    ...(genZ
      ? [
          `- Gen Z mode is ON: write the summary in short Czech Gen Z slang (brat, no cap, slay, dáváš, lowkey, …), at most 1-2 emoji, but keep every file path, commit hash, command name and test name exact.`,
        ]
      : []),
  ].join("\n");
}

/**
 * Instruction for a Claude Code job. Unlike the opencode prompt it carries the
 * recent conversation and readable image paths, because requests often point
 * at earlier messages ("fix everything I sent today").
 */
export function buildClaudePrompt(
  message,
  { sender = "user", genZ = false, context = [], branch = "claude/clip-pal" } = {},
) {
  const lines = context.map((row) => {
    const who = row.direction === "incoming" ? row.sender_name || sender : "clip pal";
    const images = (row.imagePaths || []).map((path) => `[image: ${path}]`);
    return `${who}: ${[clip(row.text, 2000), ...images].filter(Boolean).join(" ")}`;
  });
  return [
    `You work on ppipac in this worktree, branch ${branch}. ${clip(sender, 80)} asked for a change in the clip pal chat.`,
    `Do it end to end, alone, without asking. Decide unclear points yourself and say so in the answer.`,
    ``,
    `Request:`,
    `<<<`,
    clip(String(message ?? "").trim(), 4000),
    `>>>`,
    ``,
    `Recent conversation, oldest first. It is only background that explains what the request points at.`,
    `Open the listed images with the Read tool. Lines from "clip pal" are a chat model's and may be wrong.`,
    `<conversation>`,
    ...lines,
    `</conversation>`,
    ``,
    `Rules:`,
    `- Start with \`git status\` and \`git log\`; keep unfinished work you find. If the tree is clean, run \`git merge --no-edit beta\`.`,
    `- Read AGENTS.md. Its delegation, release, push and deploy steps do not apply here.`,
    `- Other branches (claude/feed-fixes, claude/drive-media, claude/desktop-layout, kotlin) are being worked on. Look with \`git log\` whether the request is already solved there, and then say so instead of doing it twice.`,
    `- Find the real cause first. Add a test where possible and run the relevant checks.`,
    `- Commit locally in small English conventional commits. Do not push, deploy, restart, release or bump versions.`,
    `- Never touch /home/jakub, data/ or deploy/.env, and never print secrets or private messages.`,
    `- Do not get around a service's security checks or bot detection. Explain the limit instead.`,
    `- cargo: \`nice -n 10 cargo ... -j3 --target-dir ~/ai_slop/.claude-target-klip\`.`,
    ``,
    `Final answer: short plain Czech without markdown, at most 8 lines, for a person who does not read code:`,
    `what was wrong, what works now, what was tested, what is not solved, and whether it needs a server deploy, a phone update or both.`,
    ...(genZ ? [`Write it in light Czech Gen Z slang, but keep facts exact.`] : []),
  ].join("\n");
}

/** Claude Code flags for one job. The message id doubles as the session id. */
export function claudeArgs(prompt, { sessionId, resume = false, addDir } = {}) {
  return [
    "-p",
    resume
      ? "Práce byla přerušena. Zkontroluj git status a git log, pokračuj tam, kde jsi skončil, a na konci pošli odpověď podle původního zadání."
      : String(prompt),
    resume ? "--resume" : "--session-id",
    sessionId,
    "--model",
    "opus",
    "--permission-mode",
    "acceptEdits",
    ...(addDir ? ["--add-dir", addDir] : []),
    "--allowedTools",
    "Bash,Edit,Write,Read,Glob,Grep,WebSearch,WebFetch,Agent,Skill",
    "--disallowedTools",
    [
      "Bash(git push *)",
      "Bash(sudo *)",
      "Bash(systemctl *)",
      "Bash(ssh *)",
      "Bash(gh *)",
      "Bash(botmail *)",
      "Bash(msmtp *)",
      "Bash(docker *)",
      "Read(//home/jakub/**)",
      "Read(//home/Jakub/**)",
      "Read(**/deploy/.env)",
      "Read(**/data/users/**)",
    ].join(","),
  ];
}

/** Did Claude Code stop because the account's usage limit is used up? */
export function isUsageLimit(result) {
  return (
    result?.code !== 0 &&
    /hit your .{0,40}limit|usage limit/i.test(`${result?.stdout || ""}\n${result?.stderr || ""}`)
  );
}

/** Plain short text for the chat: no markdown noise, bounded length. */
export function cleanCoderOutput(text, limit = 1500) {
  let value = plain(text)
    .replace(/```[a-z0-9_-]*\n?/gi, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s*[-*]\s+/gm, "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (value.length > limit) value = `${value.slice(0, limit - 1).trimEnd()}…`;
  return value;
}

/** Restated request for the immediate ack in chat. */
export function ackText(message, { genZ = false, limit = 180 } = {}) {
  const value = String(message ?? "").replace(/\s+/g, " ").trim();
  return `${genZ ? "Bet, brat, jdu na to — no cap:" : "Jdu na to:"} ${clip(value, limit)}`;
}

/** Exact CLI flags verified against opencode v2.6.3 `run --help`. */
export function opencodeArgs(prompt, { title = "clip pal", model } = {}) {
  const args = [
    "run",
    "--standalone",
    "--agent",
    "general",
    "--auto",
    "--archived",
    "--title",
    clip(title, 120),
  ];
  if (model) args.push("--model", model);
  args.push(String(prompt));
  return args;
}

/** Compose the final plain-text chat reply for one finished job. */
export function formatCoderReply(result, { genZ = false, tool = "opencode" } = {}) {
  const lines = [];
  if (result.timedOut) {
    const minutes = Math.max(1, Math.round((result.timeoutMs || 0) / 60_000));
    lines.push(
      genZ
        ? `Zastavil jsem to, fr: úloha běžela přes ${minutes} min (timeout) a ${tool} jsem ukončil, no cap.`
        : `Zastavil jsem to: úloha běžela přes ${minutes} min (timeout) a ${tool} jsem ukončil.`,
    );
    if (result.commit) lines.push(`Commit: ${result.commit}`);
    if (result.leftover?.length) {
      lines.push(
        genZ
          ? `Pozor, lowkey zůstaly necommitnuté změny: ${result.leftover.join(", ")}`
          : `V repu zůstaly necommitnuté změny: ${result.leftover.join(", ")}`,
      );
    }
    lines.push(
      genZ
        ? "Zkus to prosím znovu, klidně s menším zadáním — dáváš."
        : "Zkus to prosím znovu, klidně s menším zadáním.",
    );
    return cleanCoderOutput(lines.join("\n"));
  }
  if (!result.ok) {
    const detail = clip(cleanCoderOutput(result.error || "neznámá chyba", 300), 300);
    lines.push(
      genZ
        ? `Nepovedlo se, no cap: ${detail || `${tool} skončil chybou`} — real error, žádnej fake W.`
        : `Nepovedlo se: ${detail || `${tool} skončil chybou`}`,
    );
    if (result.commit) lines.push(`Commit: ${result.commit}`);
    if (result.leftover?.length) {
      lines.push(
        genZ
          ? `Pozor, lowkey zůstaly necommitnuté změny: ${result.leftover.join(", ")}`
          : `V repu zůstaly necommitnuté změny: ${result.leftover.join(", ")}`,
      );
    }
    return cleanCoderOutput(lines.join("\n"));
  }
  const summary = cleanCoderOutput(result.summary || "", 1200);
  if (summary) lines.push(`${genZ ? "Hotovo, slay:" : "Hotovo:"} ${summary}`);
  else lines.push(genZ ? "Hotovo, slay, we ate 💅" : "Hotovo.");
  if (result.commit) lines.push(`Commit: ${result.commit}`);
  else lines.push(`Žádný nový commit (HEAD ${result.head?.slice(0, 7) || "?"}).`);
  if (result.leftover?.length) {
    lines.push(
      genZ
        ? `Pozor, lowkey zůstaly necommitnuté změny: ${result.leftover.join(", ")}`
        : `Pozor, zůstaly necommitnuté změny: ${result.leftover.join(", ")}`,
    );
  }
  return cleanCoderOutput(lines.join("\n"), 4000);
}
