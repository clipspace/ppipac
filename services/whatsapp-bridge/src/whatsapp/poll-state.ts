//Co-created by ai DeepSeek V4.1 Flash 1214
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { access, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { WAMessageKey } from "baileys";

import type { LoggerLike } from "../events.js";
import { pollWithBallots, withCountsPartial, withVoterNames } from "../polls.js";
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
  /**
   * voter jid → display name seen for that voter (ballot push name or the
   * contact map). Kept beside the ballots because `pollWithBallots` rebuilds
   * the voter list from them and would otherwise lose the names on restart.
   */
  voterNames?: Map<string, string>;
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
  /** Optional so an older bridge can read a newer sidecar (and vice versa). */
  voterNames?: Array<[string, string]>;
  updatedAtMs?: number;
}

export const POLL_STATE_VERSION = 1;
/** On-disk envelope version; version 1 files were plaintext and are migrated. */
export const POLL_STATE_FILE_VERSION = 2;
const POLL_STATE_ENVELOPE_FORMAT = "ppipac-poll-state";
const POLL_STATE_KEY_SALT = Buffer.from("ppipac-poll-state:hkdf-salt:v2", "utf8");
const POLL_STATE_KEY_INFO = Buffer.from(
  "ppipac-poll-state:aes-256-gcm:v2",
  "utf8",
);
const POLL_STATE_AAD = Buffer.from("ppipac-poll-state:v2", "utf8");
const POLL_STATE_NONCE_BYTES = 12;
const POLL_STATE_TAG_BYTES = 16;

interface EncryptedPollStateEnvelope {
  version: number;
  format: string;
  cipher: "aes-256-gcm";
  kdf: "hkdf-sha256";
  nonce: string;
  tag: string;
  ciphertext: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errnoCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}

function privateKeyBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) {
    return value.byteLength > 0 ? new Uint8Array(value) : null;
  }
  if (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((entry) => typeof entry === "number")
  ) {
    return new Uint8Array(value as number[]);
  }
  if (isRecord(value)) {
    if (value["private"] !== undefined) return privateKeyBytes(value["private"]);
    if (value["type"] === "Buffer") {
      if (Array.isArray(value["data"])) return privateKeyBytes(value["data"]);
      if (typeof value["data"] === "string" && value["data"] !== "") {
        return privateKeyBytes(value["data"]);
      }
    }
  }
  if (typeof value === "string" && value !== "") {
    const bytes = Buffer.from(value, "base64");
    return bytes.length > 0 ? new Uint8Array(bytes) : null;
  }
  return null;
}

/**
 * Derive the sidecar encryption key from the account's stable WhatsApp identity
 * keys. The bridge already receives these credentials for the active session,
 * so no new server secret is needed; a different account/pairing derives a
 * different key, and a wrong key is treated like a corrupt file.
 */
export function derivePollStateKey(creds: unknown): Uint8Array | null {
  if (!isRecord(creds)) return null;
  const material =
    privateKeyBytes(creds["signedIdentityKey"]) ??
    privateKeyBytes(creds["noiseKey"]);
  if (material === null) return null;
  const derived = hkdfSync(
    "sha256",
    material,
    POLL_STATE_KEY_SALT,
    POLL_STATE_KEY_INFO,
    32,
  );
  material.fill(0);
  return new Uint8Array(derived);
}

function encryptPollStatePayload(
  plaintext: string,
  key: Uint8Array,
): EncryptedPollStateEnvelope {
  const nonce = randomBytes(POLL_STATE_NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(POLL_STATE_AAD);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return {
    version: POLL_STATE_FILE_VERSION,
    format: POLL_STATE_ENVELOPE_FORMAT,
    cipher: "aes-256-gcm",
    kdf: "hkdf-sha256",
    nonce: nonce.toString("base64"),
    tag: tag.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  };
}

function decryptPollStatePayload(
  envelope: Record<string, unknown>,
  key: Uint8Array,
): string {
  if (
    envelope["version"] !== POLL_STATE_FILE_VERSION ||
    envelope["format"] !== POLL_STATE_ENVELOPE_FORMAT ||
    envelope["cipher"] !== "aes-256-gcm" ||
    envelope["kdf"] !== "hkdf-sha256" ||
    typeof envelope["nonce"] !== "string" ||
    typeof envelope["tag"] !== "string" ||
    typeof envelope["ciphertext"] !== "string"
  ) {
    throw new Error("unsupported poll state envelope");
  }
  const nonce = Buffer.from(envelope["nonce"], "base64");
  const tag = Buffer.from(envelope["tag"], "base64");
  const ciphertext = Buffer.from(envelope["ciphertext"], "base64");
  if (
    nonce.length !== POLL_STATE_NONCE_BYTES ||
    tag.length !== POLL_STATE_TAG_BYTES
  ) {
    throw new Error("malformed poll state envelope");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAAD(POLL_STATE_AAD);
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");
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
    ...(state.voterNames !== undefined && state.voterNames.size > 0
      ? { voterNames: [...state.voterNames] }
      : {}),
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
    poll["options"].length === 0 ||
    !poll["options"].every(
      (option) =>
        isRecord(option) &&
        typeof option["id"] === "string" &&
        option["id"] !== "" &&
        typeof option["text"] === "string",
    )
  ) {
    return null;
  }
  if (
    typeof poll["question"] !== "string" ||
    typeof poll["id"] !== "string"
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

  const voterNames = new Map<string, string>();
  // Older sidecars rebuilt `poll.voters` from ballots but had no `voterNames`
  // map; seed from the stored voter names so those labels survive migration.
  if (Array.isArray(poll["voters"])) {
    for (const voter of poll["voters"]) {
      if (!isRecord(voter)) continue;
      const id = voter["id"];
      const name = voter["name"];
      if (typeof id !== "string" || id === "" || typeof name !== "string") {
        continue;
      }
      const trimmed = name.trim();
      if (trimmed === "" || voterNames.has(id)) continue;
      voterNames.set(id, trimmed);
    }
  }
  if (Array.isArray(value["voterNames"])) {
    for (const entry of value["voterNames"]) {
      if (!Array.isArray(entry) || entry.length !== 2) continue;
      const [voter, name] = entry;
      if (typeof voter !== "string" || voter === "") continue;
      if (typeof name !== "string" || name.trim() === "") continue;
      voterNames.set(voter, name.trim());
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
  const encKey = decodePollSecret(value["encKey"]);
  if (encKey !== null && encKey.length !== 32) return null;
  return {
    poll: withCountsPartial(
      pollWithBallots(stored, ballots, (id) => voterNames.get(id)),
      partial,
    ),
    messageId,
    chatId,
    creatorJid,
    key: key as unknown as WAMessageKey,
    encKey,
    partial,
    createdAtMs,
    ballots,
    voterNames,
    updatedAtMs,
  };
}

/** Merge two copies of one poll, preferring the fresher state. */
export function mergePollStates(
  current: PollSessionState | undefined,
  incoming: PollSessionState,
): PollSessionState {
  if (current === undefined) {
    const voterNames = namesFromState(incoming);
    return {
      ...incoming,
      ...(voterNames.size > 0 ? { voterNames } : {}),
      poll: withVoterNames(incoming.poll, (id) => voterNames.get(id)),
    };
  }
  const currentAt = current.updatedAtMs ?? 0;
  const incomingAt = incoming.updatedAtMs ?? 0;
  if (currentAt > incomingAt) {
    // The older copy can still be the only one with a secret (for example a
    // poll persisted before `updatedAtMs` existed).
    const encKey = current.encKey ?? incoming.encKey;
    const partial = current.partial || incoming.partial;
    // The fresher copy's names win; the older one only fills gaps.
    const voterNames = new Map([
      ...namesFromState(incoming),
      ...namesFromState(current),
    ]);
    const merged = { ...current, encKey, partial, voterNames };
    merged.poll = withCountsPartial(
      pollWithBallots(merged.poll, merged.ballots, (id) => voterNames.get(id)),
      partial,
    );
    return merged;
  }
  const encKey = incoming.encKey ?? current.encKey;
  const partial = incoming.partial || current.partial;
  const voterNames = new Map([
    ...namesFromState(current),
    ...namesFromState(incoming),
  ]);
  let ballots = incoming.ballots;
  if (currentAt === incomingAt) {
    // No clock ordering: union by voter, letting the incoming copy win for
    // the same voter.
    ballots = new Map([...current.ballots, ...incoming.ballots]);
  }
  const merged = { ...incoming, encKey, partial, ballots, voterNames };
  merged.poll = withCountsPartial(
    pollWithBallots(merged.poll, merged.ballots, (id) => voterNames.get(id)),
    partial,
  );
  return merged;
}

/** Every name one state copy carries, from its poll snapshot and name map. */
function namesFromState(state: PollSessionState): Map<string, string> {
  const names = new Map<string, string>();
  for (const voter of state.poll.voters) {
    const name = voter.name?.trim();
    if (name !== undefined && name !== "") names.set(voter.id, name);
  }
  for (const [id, name] of state.voterNames ?? []) {
    const trimmed = name.trim();
    if (trimmed !== "") names.set(id, trimmed);
  }
  return names;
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
 * for ballots, so the file is encrypted with AES-256-GCM (key derived from the
 * account credentials), created `0600` and written through a temp file.
 */
export class PollStateFileStore {
  private warnedUnavailable = false;

  constructor(
    private readonly path: string,
    private readonly logger: LoggerLike,
    private readonly key: Uint8Array,
  ) {
    if (key.length !== 32) {
      throw new Error("poll state encryption key must be 32 bytes");
    }
  }

  private async ensureDirectory(): Promise<void> {
    const directory = dirname(this.path);
    await mkdir(directory, { recursive: true });
    await access(directory, constants.W_OK);
    this.warnedUnavailable = false;
  }

  private logUnavailable(error: unknown): void {
    if (this.warnedUnavailable) return;
    this.warnedUnavailable = true;
    this.logger.warn(
      {
        path: this.path,
        directory: dirname(this.path),
        code: errnoCode(error) ?? "unknown",
      },
      "poll state directory is not writable; poll state stays in memory only until it becomes writable",
    );
  }

  private parsePolls(
    polls: Record<string, unknown>,
    states: Map<string, PollSessionState>,
  ): Map<string, PollSessionState> {
    for (const [messageId, value] of Object.entries(polls)) {
      try {
        const state = parsePersistedPollState(messageId, value);
        if (state === null) {
          this.logger.debug({ messageId }, "discarding unreadable poll state record");
          continue;
        }
        states.set(messageId, state);
      } catch {
        this.logger.debug({ messageId }, "discarding unreadable poll state record");
      }
    }
    return states;
  }

  async load(): Promise<Map<string, PollSessionState>> {
    const states = new Map<string, PollSessionState>();
    try {
      await this.ensureDirectory();
    } catch (error) {
      // Keep going: an existing readable file can still be loaded, and polls
      // keep working in memory. The next save retries the directory.
      this.logUnavailable(error);
    }
    let raw: string;
    try {
      raw = await readFile(this.path, "utf8");
    } catch (error) {
      const code = errnoCode(error);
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
      await this.quarantineCorruptFile();
      return states;
    }
    if (
      isRecord(parsed) &&
      parsed["version"] === POLL_STATE_FILE_VERSION
    ) {
      let decrypted: unknown;
      try {
        decrypted = JSON.parse(
          decryptPollStatePayload(parsed, this.key),
        ) as unknown;
      } catch {
        this.logger.warn(
          { path: this.path },
          "poll state file cannot be decrypted (wrong key or corrupt); quarantining it",
        );
        await this.quarantineCorruptFile();
        return states;
      }
      if (
        !isRecord(decrypted) ||
        decrypted["version"] !== POLL_STATE_VERSION ||
        !isRecord(decrypted["polls"])
      ) {
        await this.quarantineCorruptFile();
        return states;
      }
      return this.parsePolls(decrypted["polls"], states);
    }
    if (
      isRecord(parsed) &&
      parsed["version"] === POLL_STATE_VERSION &&
      isRecord(parsed["polls"])
    ) {
      // Plaintext file from before encryption was added: load it, then rewrite
      // it as an encrypted envelope.
      this.parsePolls(parsed["polls"], states);
      try {
        await this.save(states);
        this.logger.info(
          { path: this.path },
          "migrated poll state file to encrypted format",
        );
      } catch {
        // Save already logged the reason; state stays available in memory.
      }
      return states;
    }
    await this.quarantineCorruptFile();
    return states;
  }

  /** Keep a corrupt file aside so the next save cannot overwrite the evidence. */
  private async quarantineCorruptFile(): Promise<void> {
    try {
      await rename(this.path, `${this.path}.corrupt-${Date.now()}`);
    } catch {
      // Best effort; an unreadable file is replaced on the next successful save.
    }
  }

  private saveQueue: Promise<void> = Promise.resolve();
  private saveSequence = 0;

  /**
   * Serialize writes and throw on failure so the caller can re-dirty and retry.
   * Each snapshot uses its own temp file, so an older save can never clobber a
   * newer one via a shared `.tmp`.
   */
  save(states: Map<string, PollSessionState>): Promise<void> {
    const polls: Record<string, PersistedPollState> = {};
    for (const [messageId, state] of states) {
      polls[messageId] = serializePollState(state);
    }
    const snapshot = JSON.stringify({
      version: POLL_STATE_VERSION,
      updatedAt: new Date().toISOString(),
      polls,
    });
    const run = async (): Promise<void> => {
      const sequence = ++this.saveSequence;
      const tmp = `${this.path}.${process.pid}.${sequence}.tmp`;
      try {
        await this.ensureDirectory();
        const envelope = encryptPollStatePayload(snapshot, this.key);
        await writeFile(tmp, `${JSON.stringify(envelope)}\n`, {
          encoding: "utf8",
          mode: 0o600,
        });
        await rename(tmp, this.path);
        this.warnedUnavailable = false;
      } catch (error) {
        this.logUnavailable(error);
        throw error;
      }
    };
    const next = this.saveQueue.then(run, run);
    this.saveQueue = next.catch(() => {});
    return next;
  }

  clear(): Promise<void> {
    const run = async (): Promise<void> => {
      try {
        await unlink(this.path);
      } catch (error) {
        if ((error as { code?: unknown }).code !== "ENOENT") {
          throw error;
        }
      }
    };
    const next = this.saveQueue.then(run, run);
    this.saveQueue = next.catch(() => {});
    return next;
  }
}
