// Pure helpers for clip pal's code-change mode.
//
// Message rule (explicit, so it can be tested and predicted):
//   A message is a code-change request ("coder") ONLY when it is an explicit,
//   actionable coding task: it starts with an imperative action verb / command
//   (oprav, přidej, změň, uprav, commitni, zbuilduj, deploy, najdi v repu,
//   uprav soubor, English fix / implement / refactor / add / commit / deploy…).
//   Everything else goes to the normal chat model:
//     - empty messages, greetings / thanks / short acknowledgements,
//     - questions (ends with "?" or starts with a question word),
//     - complaints, bug reports, feature wishes and feelings ("nemůžu ti se
//       nahrát obrázek", "potřebuju typing indicator", "chybí mi…", "je tam
//       bug", "chtěl bych…", "bylo by fajn…", "to je ošklivé").
//   A user complaining about a bug gets a chat reply; only a clear task such
//   as "oprav v kódu…" starts a job.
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
const LEAD_IN_RE =
  /^(hele|poslechni|prosim|please|zkus|zkusme|ok|okay|jo|no|ted|teda|tak|a|hmm+|btw)[\s,:;-]+/;

// Imperative coding actions (folded, no diacritics). Only these start a coder
// job; complaints and feature wishes never reach this list.
const ACTION_START_RE =
  /^(oprav|opravit|sprav|spravit|fix|fixni|fixnout|pridej|pridat|pridejmi|zmen|zmenit|uprav|upravit|smaz|smazat|prejmenuj|prejmenovat|vytvor|vytvorit|udelej|udeleat|napis|napsat|implementuj|implementovat|refaktoruj|refaktorovat|commitni|commitnout|commit|pushni|pushnout|push|nasad|nasadit|deployni|deployovat|deploy|zbuilduj|zbuildit|buildni|build|sestav|sestavit|najdi|najit|prohledej|prohledat|odstran|odstranit|presun|presunout|prepis|prepsat|zprovozni|zprovoznit|otestuj|otestovat|zkontroluj|zkontrolovat|dopln|doplnit|zapracuj|zapracovat|add|implement|refactor|remove|delete|rename|create|update|change|build|commit|push|deploy|fix|find|search|test|run|write|edit|modify|rewrite|replace|drop|check)\b/;

/**
 * Classify one incoming clip pal message: "coder" or "chat".
 * The rule is documented at the top of this file.
 */
export function classifyMessage(text) {
  const value = String(text ?? "").trim();
  if (!value) return "chat";
  if (GREETING_RE.test(value)) return "chat";
  const folded = fold(value);
  if (folded.endsWith("?")) return "chat";
  if (QUESTION_START_RE.test(folded)) return "chat";
  let lead = folded.replace(/^[\s,.:;-]+/, "");
  for (let i = 0; i < 3; i += 1) {
    const next = lead.replace(LEAD_IN_RE, "").trim();
    if (next === lead) break;
    lead = next;
  }
  if (ACTION_START_RE.test(lead)) return "coder";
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
          `- Gen Z mode is ON: write the summary in short Czech Gen Z slang (brat, no cap, slay, dáváš, lowkey, …), at most 1-2 emoji, but keep every file path, commit hash, command name and test name exact.`,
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
export function formatCoderReply(result, { genZ = false } = {}) {
  const lines = [];
  if (result.timedOut) {
    const minutes = Math.max(1, Math.round((result.timeoutMs || 0) / 60_000));
    lines.push(
      genZ
        ? `Zastavil jsem to, fr: úloha běžela přes ${minutes} min (timeout) a opencode jsem ukončil, no cap.`
        : `Zastavil jsem to: úloha běžela přes ${minutes} min (timeout) a opencode jsem ukončil.`,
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
        ? `Nepovedlo se, no cap: ${detail || "opencode skončil chybou"} — real error, žádnej fake W.`
        : `Nepovedlo se: ${detail || "opencode skončil chybou"}`,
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
