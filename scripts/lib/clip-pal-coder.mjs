// Pure helpers for clip pal's code-change mode.
//
// Message rule (explicit, so it can be tested and predicted):
//   Everything Jachym sends to clip pal is treated as a code-change request
//   UNLESS it is:
//     - empty,
//     - a greeting / thanks / short acknowledgement (ahoj, čau, díky, ok…),
//     - a question: ends with "?" or starts with a question word
//       (co, jak, proč, kde, kdy, kdo, kolik, jestli, zda, můžeš, je, … or
//       English what/how/why/can/do/is/…).
//   Such messages go to the normal chat model and never start a job.
//
// Nothing here spawns a process or calls a model; see scripts/clip-pal-coder.mjs
// for the worker.

/** Strip ANSI colours a headless run may still emit. */
export function plain(text) {
  // eslint-disable-next-line no-control-regex
  return String(text ?? "").replace(/\u001b\[[0-9;]*[A-Za-z]/g, "");
}

function clip(text, limit) {
  const value = String(text ?? "");
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

const GREETING_RE =
  /^(ahoj|čau|cau|nazdar|zdar|dobrý den|dobry den|děkuji|děkuju|dekuji|diky|díky|thx|thanks|ok|okay|ok1|ano|ne|jo|njo|hmm+|test)[\s!.,]*$/i;

// Words that start a question rather than a change request. Imperative verbs
// ("přidej", "oprav", "změň") are deliberately not in this list.
const QUESTION_START_RE =
  /^(co|jak|jaký|jaká|jaké|jakym|jakým|proč|proc|kde|kdy|kdo|kolik|či|ci|jestli|zda|můžeš|muzes|může|muze|můžu|muzu|můžeme|muzeme|je|jsou|byl|byla|bylo|bude|budou|máš|mas|máte|mate|chceš|chces|víš|vis|what|how|why|who|when|where|which|can|could|do|does|did|is|are|will|would|should|may|have|has)\b/i;

/**
 * Classify one incoming clip pal message: "coder" or "chat".
 * The rule is documented at the top of this file.
 */
export function classifyMessage(text) {
  const value = String(text ?? "").trim();
  if (!value) return "chat";
  if (GREETING_RE.test(value)) return "chat";
  if (value.endsWith("?")) return "chat";
  if (QUESTION_START_RE.test(value)) return "chat";
  return "coder";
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
export function buildCoderPrompt(message, { sender = "user", genZ = false } = {}) {
  const request = clip(String(message ?? "").trim(), 4000);
  return [
    `You are working in the ppipac repo (clip pal coder mode), branch beta.`,
    `This is a change request from ${clip(sender, 80)} sent through the clip pal chat.`,
    `Implement it now, end to end, without asking unless truly blocked.`,
    ``,
    `Request:`,
    `<<<`,
    request,
    `>>>`,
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
          `- Gen Z mode is ON: write the summary in short Gen Z Czech slang with at most 1-2 emoji, but keep every file path, commit hash, command name and test name exact.`,
        ]
      : []),
  ].join("\n");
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
  return `${genZ ? "Jdu na to, brat:" : "On it:"} ${clip(value, limit)}`;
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
export function formatCoderReply(result, { genZ = false } = {}) {
  const lines = [];
  if (result.timedOut) {
    const minutes = Math.max(1, Math.round((result.timeoutMs || 0) / 60_000));
    lines.push(
      genZ
        ? `Zastavil jsem to, fr: úloha běžela přes ${minutes} min (timeout) a opencode jsem ukončil.`
        : `Zastavil jsem to: úloha běžela přes ${minutes} min (timeout) a opencode jsem ukončil.`,
    );
    if (result.commit) lines.push(`Commit: ${result.commit}`);
    if (result.leftover?.length) {
      lines.push(`V repu zůstaly necommitnuté změny: ${result.leftover.join(", ")}`);
    }
    lines.push("Zkus to prosím znovu, klidně s menším zadáním.");
    return cleanCoderOutput(lines.join("\n"));
  }
  if (!result.ok) {
    const detail = clip(cleanCoderOutput(result.error || "neznámá chyba", 300), 300);
    lines.push(
      genZ
        ? `Nepovedlo se, no cap: ${detail || "opencode skončil chybou"}`
        : `Nepovedlo se: ${detail || "opencode skončil chybou"}`,
    );
    if (result.commit) lines.push(`Commit: ${result.commit}`);
    if (result.leftover?.length) {
      lines.push(`V repu zůstaly necommitnuté změny: ${result.leftover.join(", ")}`);
    }
    return cleanCoderOutput(lines.join("\n"));
  }
  const summary = cleanCoderOutput(result.summary || "", 1200);
  if (summary) lines.push(`${genZ ? "Hotovo, slay:" : "Hotovo:"} ${summary}`);
  else lines.push(genZ ? "Hotovo, slay 💅" : "Hotovo.");
  if (result.commit) lines.push(`Commit: ${result.commit}`);
  else lines.push(`Žádný nový commit (HEAD ${result.head?.slice(0, 7) || "?"}).`);
  if (result.leftover?.length) {
    lines.push(`Pozor, zůstaly necommitnuté změny: ${result.leftover.join(", ")}`);
  }
  return cleanCoderOutput(lines.join("\n"), 4000);
}
