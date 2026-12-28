// Pure helpers for clip pal's admin-only research-agent controls.
//
// Trusted accounts (same allowlist as coder mode, canUseCoder) can
// enable/disable the research / security-watch agents from the clip pal DM
// with explicit chat commands:
//   "zapni research agenty" / "enable research agents"
//   "vypni research agenty" / "disable research agents"
//   "stav research agentů" / "status research agents"
// The command is parsed deterministically before routing, so it never spends
// a model call and never falls through to the coder worker. Persistent state
// and the OpenCode automation API live in scripts/clip-pal-research.mjs.
//
// Nothing here touches the filesystem, spawns a process or calls a model.

function clip(text, limit) {
  const value = String(text ?? "");
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}

/** Lowercase, diacritics-free form so regexes stay readable and predictable. */
export function fold(text) {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const LEAD_IN_RE =
  /^(?:ahoj|cau|nazdar|zdar|hele|poslechni|prosim|please|kamo|brat|bet|ok|okay|jo|no|tak|a|ted|teda|btw|clippale|klipy|klipe|clipe|pane|mi|nam|uz)\b[\s,:;-]*/;
const REQUEST_LEAD_IN_RE =
  /^(?:muzes|mohl bys|mohla bys|muzeme|can you|could you|would you|please)\b[\s,:;-]*/;
const TRAILING_FILLER_RE =
  /\s+(?:prosim|please|diky|dik|thx|hned|ted|teď|right now|atd|atd\.|etc\.?|a tak dal)\s*$/;

const ENABLE_VERB_RE =
  /^(?:zapni|zapnout|zapnete|zapneme|zapnuty|zapnute|zapnuta|zapinej|zapinat|enable|turn on|switch on|activate|start|spust|spustit|nastartuj|obnov|resume)\b[\s,:;-]*/;
const DISABLE_VERB_RE =
  /^(?:vypni|vypnout|vypnete|vypneme|vypnuty|vypnute|vypnuta|vypinej|vypinat|disable|turn off|switch off|deactivate|stop|zastav|zastavit|pozastav|pozastavit|pauzni|pauznout|pause)\b[\s,:;-]*/;
const STATUS_PREFIX_RE =
  /^(?:stav|status|zkontroluj|check|show|list|vypis|jak\s+(?:jsou|je)\s+na\s+tom|jak\s+to\s+vypada|jsou\s+.*\b(?:zapnute|zapnuty|vypnute|vypnuty|aktivni)|je\s+.*\b(?:zapnuty|zapnuta|vypnuty|vypnuta))\b/;

// A target phrase for the research / security-watch family. Bare "agent" is
// accepted because in this DM an agent toggle means the research agents; other
// targets (coder, kotlin port, price alerts, mail) are rejected below.
const RESEARCH_TARGET_RE =
  /(?:\bresearch\b|\bvyzkum\w*\b|\bsecurity\s*watch\b|\bsecurity\s+agent\w*\b|\bsecurity\b|\bwatch\s+agent\w*\b|\bwatch\b|\bsocial\s+platform\w*\b|\bsocialni\s+sit\w*\b|\bdenni\s+(?:social|research|watch|security)\w*\b|\bdaily\s+(?:social|research|watch|security)\w*\b|\bagent\w*\b)/;
const OTHER_TARGET_RE =
  /\b(?:coder|coding|kod\w*|opencode|kotlin|price|cena|ceny|email|mail|kalendar|calendar|reminder|polls?|hlasovan\w*)\b/;
const OTHER_ACTION_RE =
  /\b(?:oprav\w*|pridej\w*|zmen\w*|uprav\w*|smaz\w*|commitni|commitnout|pushni|pushnout|deployni|deploy\w*|implementuj\w*|refaktoruj\w*|fix|implement|refactor|deploy|build\w*|zbuilduj\w*)\b/;

function stripLeadIns(value) {
  let lead = value.replace(/^[\s,.:;-]+/, "");
  for (let i = 0; i < 4; i += 1) {
    let next = lead.replace(LEAD_IN_RE, "").replace(REQUEST_LEAD_IN_RE, "").trim();
    next = next.replace(TRAILING_FILLER_RE, "").trim();
    if (next === lead) break;
    lead = next;
  }
  return lead.replace(TRAILING_FILLER_RE, "").trim();
}

/**
 * Parse one clip pal DM into an admin research command, or null when the text
 * is ordinary chat. Recognizes Czech and English imperative phrasing, plus the
 * short "research agents on/off/status" form.
 */
export function parseResearchAdminCommand(text) {
  const folded = fold(text);
  if (!folded) return null;
  const lead = stripLeadIns(folded);
  if (!lead) return null;

  let action = null;
  let rest = "";

  const subjectFirst = /^(research(?:\s+agent\w*)?|security\s+watch(?:\s+agent\w*)?|watch\s+agent\w*|agent\w*)\s+(on|off|enable|disable|zapnout|vypnout|zapni|vypni|status|stav)\b(.*)$/.exec(
    lead,
  );
  if (subjectFirst) {
    const word = subjectFirst[2];
    if (word === "on" || word === "enable" || word === "zapnout" || word === "zapni") {
      action = "enable";
    } else if (word === "off" || word === "disable" || word === "vypnout" || word === "vypni") {
      action = "disable";
    } else {
      action = "status";
    }
    rest = subjectFirst[3] || "";
  } else if (ENABLE_VERB_RE.test(lead)) {
    action = "enable";
    rest = lead.replace(ENABLE_VERB_RE, "").trim();
  } else if (DISABLE_VERB_RE.test(lead)) {
    action = "disable";
    rest = lead.replace(DISABLE_VERB_RE, "").trim();
  } else if (STATUS_PREFIX_RE.test(lead)) {
    action = "status";
    rest = lead;
  } else {
    return null;
  }

  // The target must name research/security/watch/agents. Keep ordinary
  // questions ("proč jsou research agenti vypnuté?") out: verbs/question
  // prefixes were checked above before we ever get here.
  if (!RESEARCH_TARGET_RE.test(rest) && !RESEARCH_TARGET_RE.test(lead)) return null;
  if (OTHER_TARGET_RE.test(lead)) return null;
  if (OTHER_ACTION_RE.test(rest)) return null;

  return { action, target: "research" };
}

function normalizeRepoPath(path) {
  return String(path ?? "").trim().replace(/\/+$/, "");
}

/**
 * Select ppipac research / security-watch automations from an OpenCode
 * automation list. Explicit automation ids override name/directory matching.
 */
export function selectResearchAutomations(
  automations,
  { repoRoot = "", ids = [] } = {},
) {
  const list = Array.isArray(automations) ? automations : [];
  const pinned = new Set((Array.isArray(ids) ? ids : []).map((id) => String(id).trim()).filter(Boolean));
  const root = normalizeRepoPath(repoRoot);
  return list.filter((automation) => {
    if (!automation || typeof automation !== "object") return false;
    const id = String(automation.id ?? "");
    if (!id) return false;
    if (pinned.size > 0) return pinned.has(id);
    const dir = normalizeRepoPath(automation.directory ?? automation.dir ?? "");
    if (root && dir !== root) return false;
    const name = fold(automation.name ?? "");
    return /(?:research|security|social\s*platform|socialni\s*site|vyzkum|watch)/.test(name);
  });
}

/** Parse `opencode api GET /api/experimental/automation` output. */
export function parseAutomationListOutput(output) {
  let parsed;
  try {
    parsed = JSON.parse(String(output ?? "").trim() || "null");
  } catch (error) {
    return { ok: false, error: `invalid automation list JSON: ${error.message}` };
  }
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && Array.isArray(parsed.data)
      ? parsed.data
      : null;
  if (!list) return { ok: false, error: "automation list response had no data array" };
  return {
    ok: true,
    automations: list
      .filter((item) => item && typeof item === "object" && item.id)
      .map((item) => ({
        id: String(item.id),
        name: String(item.name ?? item.id),
        status: String(item.status ?? "unknown").toLowerCase(),
        directory: item.directory ?? item.dir ?? "",
        nextDueAt: item.nextDueAt ?? item.next_due_at ?? null,
        lastOutcome: item.lastOutcome ?? item.last_outcome ?? null,
      })),
  };
}

export function emptyResearchState() {
  return { enabled: null, updatedAt: null, updatedBy: null, automations: [] };
}

/** Normalize whatever is in the state file (missing/corrupt = empty state). */
export function normalizeResearchState(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return emptyResearchState();
  const enabled =
    typeof value.enabled === "boolean" ? value.enabled : null;
  const automations = Array.isArray(value.automations)
    ? value.automations
        .filter((item) => item && typeof item === "object" && item.id)
        .map((item) => ({
          id: String(item.id),
          name: String(item.name ?? item.id),
          status: String(item.status ?? "unknown").toLowerCase(),
        }))
    : [];
  return {
    enabled,
    updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : null,
    updatedBy: typeof value.updatedBy === "string" ? value.updatedBy : null,
    automations,
  };
}

function statusLabel(status) {
  if (status === "active") return "zapnutá";
  if (status === "paused") return "vypnutá";
  if (status === "done") return "dokončená";
  return String(status || "neznámá");
}

function automationLines(automations, limit = 8) {
  return (Array.isArray(automations) ? automations : [])
    .slice(0, limit)
    .map((item) => `• ${clip(item.name || item.id, 80)} — ${statusLabel(item.status)}`);
}

/** Compose the deterministic chat reply for one admin research command. */
export function formatResearchReply(result, { genZ = false } = {}) {
  const kind = result?.kind;
  if (kind === "denied") {
    return genZ
      ? "Tohle může přepínat jen trusted účet, no cap — pošli to z admina, brat."
      : "Research agenty může přepínat jen trusted/admin účet.";
  }
  if (kind === "error") {
    return `Nepovedlo se to přepnout: ${clip(result.message || "neznámá chyba", 300)}`;
  }
  if (kind === "status") {
    const automations = Array.isArray(result.automations) ? result.automations : [];
    const state = normalizeResearchState(result.state);
    const lines = [];
    if (automations.length === 0) {
      lines.push("Research agenty: v OpenCode jsem nenašel žádnou research/security-watch automatizaci pro tenhle repo.");
    } else {
      const enabled = automations.some((item) => item.status === "active");
      lines.push(`Research agenty: ${enabled ? "zapnuté" : "vypnuté"}`);
      lines.push(...automationLines(automations));
    }
    if (state.updatedBy) {
      lines.push(`Naposledy přepnul ${clip(state.updatedBy, 40)} (${state.updatedAt || "?"})`);
    }
    return clip(lines.join("\n"), 4000);
  }
  if (kind === "toggled") {
    const enabled = Boolean(result.enabled);
    const automations = Array.isArray(result.automations) ? result.automations : [];
    const names = automations.map((item) => clip(item.name || item.id, 80)).join(", ");
    const changed = Number(result.changed) > 0;
    const lines = [];
    if (enabled) {
      lines.push(
        changed
          ? `${genZ ? "Bet, brat — " : ""}research agenty jsem zapnul.`
          : `Research agenty už jsou zapnuté${genZ ? ", no cap" : ""}.`,
      );
    } else {
      lines.push(
        changed
          ? `${genZ ? "Hotovo, brat — " : ""}research agenty jsem vypnul.`
          : `Research agenty už jsou vypnuté${genZ ? ", no cap" : ""}.`,
      );
    }
    if (names) lines.push(names);
    return clip(lines.join("\n"), 4000);
  }
  return "Research agenty: příkaz jsem nerozpoznal.";
}
