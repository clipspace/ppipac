//Co-created by ai DeepSeek V4.1 Flash 1214
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { WAMessageKey } from "baileys";

import type { LoggerLike } from "../events.js";
import { pollWithBallots, withCountsPartial } from "../polls.js";
import type { BridgePoll } from "../types.js";

/**
 * One native poll's durable state.
 *
 * WhatsApp seals every ballot with the poll creation message's 32-byte
 * `messageSecret`; a restart without it means no received vote can be decrypted
 * and no outgoing ballot can be sealed. The state is small enough to keep next
 * to the session on disk, independent of the opaque credentials blob (which is
 * capped and replaced wholesale whenever Signal keys rotate).
 */
export interface PollSessionState {
  poll: BridgePoll;
  /** WhatsApp message id of the poll creation message. */
  messageId: string;
  chatId: string;
  creatorJid: string;
  /** Key of the poll creation message; WA matches a ballot against it. */
  key: WAMessageKey;
  encKey: Uint8Array | null;
  partial: boolean;
  /** WhatsApp timestamp of the creation message, when known. */
  createdAtMs: number | null;
  /** voter jid → selected stable option ids (one ballot per voter). */
  ballots: Map<string, string[]>;
  /** Wall-clock time of the last mutation; picks the newer copy on load. */
  updatedAtMs?: number;
}

/** Poll state as it is stored on disk and in the auth key-value bucket. */
export interface PersistedPollState {
  version: number;
  messageId: string;
  chatId: string;
  creatorJid: string;
  key: WAMessageKey;
  /** base64 of the 32-byte poll message secret. */
  encKey: string | null;
  partial: boolean;
  createdAtMs: number | null;
  poll: BridgePoll;
  ballots: Array<[string, string[]]>;
  updatedAtMs?: number;
}

export const POLL_STATE_VERSION = 1;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function serializePollState(state: PollSessionState): PersistedPollState {
  return {
    version: POLL_STATE_VERSION,
    messageId: state.messageId,
    chatId: state.chatId,
    creatorJid: state.creatorJid,
    key: state.key,
    encKey:
      state.encKey === null
        ? null
        : Buffer.from(state.encKey).toString("base64"),
    partial: state.partial,
    createdAtMs: state.createdAtMs,
    poll: state.poll,
    ballots: [...state.ballots].map(([voter, optionIds]) => [
      voter,
      [...optionIds],
    ]),
    ...(typeof state.updatedAtMs === "number"
      ? { updatedAtMs: state.updatedAtMs }
      : {}),
  };
}

export function decodePollSecret(value: unknown): Uint8Array | null {
  if (typeof value !== "string" || value === "") return null;
  const bytes = Buffer.from(value, "base64");
  return bytes.length === 0 ? null : new Uint8Array(bytes);
}

export function parsePersistedPollState(
  messageId: string,
  value: unknown,
): PollSessionState | null {
  if (!isRecord(value) || value["version"] !== POLL_STATE_VERSION) return null;
  if (value["messageId"] !== messageId) return null;
  const chatId = value["chatId"];
  const creatorJid = value["creatorJid"];
  const key = value["key"];
  if (typeof chatId !== "string" || chatId === "") return null;
  if (typeof creatorJid !== "string") return null;
  if (!isRecord(key) || typeof key["id"] !== "string") return null;
  const poll = value["poll"];
  if (
    !isRecord(poll) ||
    !Array.isArray(poll["options"]) ||
    poll["options"].length === 0
  ) {
    return null;
  }

  const ballots = new Map<string, string[]>();
  if (Array.isArray(value["ballots"])) {
    for (const entry of value["ballots"]) {
      if (!Array.isArray(entry) || entry.length !== 2) continue;
      const [voter, optionIds] = entry;
      if (typeof voter !== "string" || !Array.isArray(optionIds)) continue;
      if (!optionIds.every((id): id is string => typeof id === "string")) {
        continue;
      }
      ballots.set(voter, [...optionIds]);
    }
  }

  const stored = poll as unknown as BridgePoll;
  const partial = value["partial"] === true;
  const createdAtMs =
    typeof value["createdAtMs"] === "number" &&
    Number.isFinite(value["createdAtMs"])
      ? value["createdAtMs"]
      : null;
  const updatedAtMs =
    typeof value["updatedAtMs"] === "number" &&
    Number.isFinite(value["updatedAtMs"])
      ? value["updatedAtMs"]
      : 0;
  return {
    poll: withCountsPartial(pollWithBallots(stored, ballots), partial),
    messageId,
    chatId,
    creatorJid,
    key: key as unknown as WAMessageKey,
    encKey: decodePollSecret(value["encKey"]),
    partial,
    createdAtMs,
    ballots,
    updatedAtMs,
  };
}

/** Merge two copies of one poll, preferring the fresher state. */
export function mergePollStates(
  current: PollSessionState | undefined,
  incoming: PollSessionState,
): PollSessionState {
  if (current === undefined) return incoming;
  const currentAt = current.updatedAtMs ?? 0;
  const incomingAt = incoming.updatedAtMs ?? 0;
  if (currentAt > incomingAt) {
    // The older copy can still be the only one with a secret (for example a
    // poll persisted before `updatedAtMs` existed).
    const encKey = current.encKey ?? incoming.encKey;
    const merged = { ...current, encKey };
    merged.poll = withCountsPartial(
      pollWithBallots(merged.poll, merged.ballots),
      merged.partial,
    );
    return merged;
  }
  const encKey = incoming.encKey ?? current.encKey;
  const partial = incoming.partial || current.partial;
  const merged = { ...incoming, encKey, partial };
  merged.poll = withCountsPartial(
    pollWithBallots(merged.poll, merged.ballots),
    partial,
  );
  return merged;
}

/** Per-user poll state file path, or null when persistence is disabled. */
export function pollStateFilePath(
  dir: string | undefined,
  userId: string,
): string | null {
  if (dir === undefined || dir.trim() === "") return null;
  const safe = userId.replace(/[^A-Za-z0-9_-]/g, "_");
  return join(dir, `polls-${safe}.json`);
}

/**
 * Debounced, atomic poll-state file store. Poll secrets are bearer-like material
 * for ballots, so the file is created `0600` and written through a temp file.
 */
export class PollStateFileStore {
  constructor(
    private readonly path: string,
    private readonly logger: LoggerLike,
  ) {}

  async load(): Promise<Map<string, PollSessionState>> {
    const states = new Map<string, PollSessionState>();
    let raw: string;
    try {
      raw = await readFile(this.path, "utf8");
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (code !== "ENOENT") {
        this.logger.warn(
          { path: this.path, error: String((error as Error).message ?? error) },
          "poll state file is unreadable; starting empty",
        );
      }
      return states;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      this.logger.warn({ path: this.path }, "poll state file is not valid JSON");
      return states;
    }
    if (!isRecord(parsed) || parsed["version"] !== POLL_STATE_VERSION) {
      return states;
    }
    const polls = parsed["polls"];
    if (!isRecord(polls)) return states;
    for (const [messageId, value] of Object.entries(polls)) {
      const state = parsePersistedPollState(messageId, value);
      if (state === null) {
        this.logger.debug({ messageId }, "discarding unreadable poll state record");
        continue;
      }
      states.set(messageId, state);
    }
    return states;
  }

  async save(states: Map<string, PollSessionState>): Promise<void> {
    const polls: Record<string, PersistedPollState> = {};
    for (const [messageId, state] of states) {
      polls[messageId] = serializePollState(state);
    }
    const payload = JSON.stringify({
      version: POLL_STATE_VERSION,
      updatedAt: new Date().toISOString(),
      polls,
    });
    const tmp = `${this.path}.tmp`;
    try {
      await mkdir(dirname(this.path), { recursive: true });
      await writeFile(tmp, `${payload}\n`, { encoding: "utf8", mode: 0o600 });
      await rename(tmp, this.path);
    } catch (error) {
      this.logger.warn(
        { path: this.path, error: String((error as Error).message ?? error) },
        "could not persist poll state",
      );
    }
  }

  async clear(): Promise<void> {
    try {
      await unlink(this.path);
    } catch (error) {
      if ((error as { code?: unknown }).code !== "ENOENT") {
        this.logger.warn(
          { path: this.path, error: String((error as Error).message ?? error) },
          "could not clear poll state",
        );
      }
    }
  }
}
