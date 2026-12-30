/**
 * WhatsApp status classification and freshness rules shared by every screen.
 *
 * The bridge can briefly drop and re-open its socket while the phone stays
 * linked. A transient `reconnecting` (or `connecting`) state is not an alarm
 * and must not make the app look unlinked; only a real `disconnected`/`error`
 * is down. Status payloads also carry `updated_at` (and optionally a monotonic
 * sequence); older payloads without either keep working as before.
 */
import type { WhatsAppStatus } from "@ppipac/contracts";

export type WhatsAppUiState =
  | "connected"
  | "reconnecting"
  | "pairing"
  | "error"
  | "disconnected";

type LooseRecord = Record<string, unknown>;

function recordOf(value: unknown): LooseRecord | null {
  return value && typeof value === "object" ? (value as LooseRecord) : null;
}

export function whatsappStateWord(
  status: WhatsAppStatus | null | undefined,
): string {
  const record = recordOf(status);
  return typeof record?.state === "string" ? record.state : "";
}

export function whatsappUiState(
  status: WhatsAppStatus | null | undefined,
): WhatsAppUiState {
  switch (whatsappStateWord(status)) {
    case "connected":
      return "connected";
    case "reconnecting":
    case "connecting":
      return "reconnecting";
    case "pairing":
      return "pairing";
    case "error":
      return "error";
    default:
      return "disconnected";
  }
}

export function isWhatsAppConnected(
  status: WhatsAppStatus | null | undefined,
): boolean {
  return whatsappUiState(status) === "connected";
}

export function isWhatsAppReconnecting(
  status: WhatsAppStatus | null | undefined,
): boolean {
  return whatsappUiState(status) === "reconnecting";
}

export function isWhatsAppPairing(
  status: WhatsAppStatus | null | undefined,
): boolean {
  return whatsappUiState(status) === "pairing";
}

/** Still linked to WhatsApp: connected or briefly reconnecting. */
export function isWhatsAppLinked(
  status: WhatsAppStatus | null | undefined,
): boolean {
  const ui = whatsappUiState(status);
  return ui === "connected" || ui === "reconnecting";
}

/** Only a real outage is an alarm; transient reconnect/pairing is not. */
export function isWhatsAppDown(
  status: WhatsAppStatus | null | undefined,
): boolean {
  const ui = whatsappUiState(status);
  return ui === "disconnected" || ui === "error";
}

function timestampOf(record: LooseRecord | null): number | null {
  if (!record) return null;
  const raw = record.updated_at ?? record.updatedAt;
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function sequenceOf(record: LooseRecord | null): number | null {
  if (!record) return null;
  for (const key of ["sequence", "seq", "revision", "status_seq", "statusSeq"]) {
    const raw = record[key];
    if (typeof raw === "number" && Number.isFinite(raw)) {
      // Zero is the legacy "no sequence" value on the wire.
      return raw > 0 ? raw : null;
    }
    if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return null;
}

function sameWhatsAppContent(
  current: LooseRecord | null,
  incoming: LooseRecord | null,
): boolean {
  if (!current || !incoming) return false;
  return (
    current.state === incoming.state &&
    Boolean(current.connected) === Boolean(incoming.connected) &&
    (current.phone_number ?? null) === (incoming.phone_number ?? null) &&
    (current.last_error ?? null) === (incoming.last_error ?? null) &&
    (current.last_error_code ?? null) === (incoming.last_error_code ?? null)
  );
}

function freshnessSaysStale(
  current: LooseRecord | null,
  incoming: LooseRecord | null,
  sameContent: boolean,
): boolean {
  if (!current || !incoming) return false;
  const currentTime = timestampOf(current);
  const incomingTime = timestampOf(incoming);
  // Older payloads without a timestamp keep existing behaviour.
  if (currentTime === null || incomingTime === null) return false;
  if (incomingTime < currentTime) return true;
  if (incomingTime > currentTime) return false;
  // Same timestamp: the monotonic sequence breaks ties. Zero means legacy.
  const currentSequence = sequenceOf(current);
  const incomingSequence = sequenceOf(incoming);
  if (currentSequence === null && incomingSequence === null) return false;
  const currentRank = currentSequence ?? 0;
  const incomingRank = incomingSequence ?? 0;
  if (incomingRank < currentRank) return true;
  if (incomingRank === currentRank) return !sameContent;
  return false;
}

export function isStaleWhatsAppStatus(
  current: WhatsAppStatus | null | undefined,
  incoming: WhatsAppStatus | null | undefined,
): boolean {
  const currentRecord = recordOf(current);
  const incomingRecord = recordOf(incoming);
  return freshnessSaysStale(
    currentRecord,
    incomingRecord,
    sameWhatsAppContent(currentRecord, incomingRecord),
  );
}

/** Return `current` when `incoming` would rewrite it with older state. */
export function selectWhatsAppStatus(
  current: WhatsAppStatus | null,
  incoming: WhatsAppStatus | null,
): WhatsAppStatus | null {
  if (!incoming) return current;
  return isStaleWhatsAppStatus(current, incoming) ? current : incoming;
}

export interface AccountOrderLike {
  status?: unknown;
  last_error?: string | null;
  updated_at?: string;
  updatedAt?: string;
  sequence?: unknown;
  seq?: unknown;
  revision?: unknown;
}

function sameAccountContent(
  current: LooseRecord | null,
  incoming: LooseRecord | null,
): boolean {
  if (!current || !incoming) return false;
  return (
    current.status === incoming.status &&
    (current.last_error ?? null) === (incoming.last_error ?? null)
  );
}

export function isStaleAccountUpdate(
  current: AccountOrderLike | null | undefined,
  incoming: AccountOrderLike | null | undefined,
): boolean {
  const currentRecord = recordOf(current);
  const incomingRecord = recordOf(incoming);
  return freshnessSaysStale(
    currentRecord,
    incomingRecord,
    sameAccountContent(currentRecord, incomingRecord),
  );
}

/**
 * Merge an authoritative account list with the current local list, keeping a
 * fresher local row when the response is older. New server rows still win and
 * removed ids still disappear.
 */
export function mergeAccountsByFreshness<T extends AccountOrderLike & { id: string }>(
  current: T[],
  incoming: T[],
): T[] {
  const byId = new Map(current.map((account) => [account.id, account]));
  return incoming.map((account) => {
    const existing = byId.get(account.id);
    return existing && isStaleAccountUpdate(existing, account)
      ? existing
      : account;
  });
}
