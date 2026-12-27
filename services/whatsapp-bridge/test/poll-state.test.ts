import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { LoggerLike } from "../src/events.js";
import { emptyPoll, normalizePollInput } from "../src/polls.js";
import {
  PollStateFileStore,
  derivePollStateKey,
  mergePollStates,
  parsePersistedPollState,
  pollStateFilePath,
  serializePollState,
  type PollSessionState,
} from "../src/whatsapp/poll-state.js";

const logger: LoggerLike = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => logger,
};

const TEST_KEY = new Uint8Array(32).fill(9);
const OTHER_KEY = new Uint8Array(32).fill(8);

function captureWarnings(): {
  warnings: Array<{ context: unknown; message: string }>;
  logger: LoggerLike;
} {
  const warnings: Array<{ context: unknown; message: string }> = [];
  const capturing: LoggerLike = {
    debug: () => {},
    info: () => {},
    warn: (context, message) => {
      warnings.push({ context, message: message ?? "" });
    },
    error: () => {},
    child: () => capturing,
  };
  return { warnings, logger: capturing };
}

function pollState(messageId = "poll-1"): PollSessionState {
  return {
    poll: emptyPoll(
      normalizePollInput({ question: "Lunch?", options: ["Pizza", "Sushi"] }, messageId),
      { id: messageId, native: true, countsPartial: true },
    ),
    messageId,
    chatId: "1203630@g.us",
    creatorJid: "15550001111@s.whatsapp.net",
    key: {
      remoteJid: "1203630@g.us",
      fromMe: false,
      id: messageId,
      participant: "15550001111@s.whatsapp.net",
    },
    encKey: new Uint8Array(32).fill(7),
    partial: true,
    createdAtMs: 1_700_000_000_000,
    ballots: new Map([["15550002222@s.whatsapp.net", ["opt-1"]]]),
    voterNames: new Map([["15550002222@s.whatsapp.net", "Ada"]]),
    updatedAtMs: 1_700_000_100_000,
  };
}

describe("poll state file store", () => {
  it("derives a stable key from stable credential keys and rejects empty material", () => {
    const credsA = {
      signedIdentityKey: { private: new Uint8Array(32).fill(1), public: new Uint8Array(32) },
      noiseKey: { private: new Uint8Array(32).fill(2), public: new Uint8Array(32) },
    };
    const same = {
      signedIdentityKey: {
        private: { type: "Buffer", data: Array.from({ length: 32 }, () => 1) },
      },
      noiseKey: { private: Buffer.alloc(32, 2) },
    };
    const keyA = derivePollStateKey(credsA);
    const keyA2 = derivePollStateKey(same);
    expect(keyA).not.toBeNull();
    expect(keyA?.length).toBe(32);
    expect(Buffer.from(keyA!).equals(Buffer.from(keyA2!))).toBe(true);

    const other = derivePollStateKey({
      signedIdentityKey: { private: new Uint8Array(32).fill(3) },
    });
    expect(Buffer.from(keyA!).equals(Buffer.from(other!))).toBe(false);
    expect(derivePollStateKey({})).toBeNull();
    expect(derivePollStateKey(null)).toBeNull();
  });

  it("quarantines corrupt JSON and unsupported versions instead of overwriting them", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ppipac-poll-store-"));
    try {
      const path = join(dir, "polls-user.json");
      await writeFile(path, "{not valid json", { mode: 0o600 });
      const store = new PollStateFileStore(path, logger, TEST_KEY);
      expect((await store.load()).size).toBe(0);
      const entries = await readdir(dir);
      expect(entries).not.toContain("polls-user.json");
      const quarantined = entries.find((entry) =>
        entry.startsWith("polls-user.json.corrupt-"),
      );
      expect(quarantined).toBeDefined();
      expect(await readFile(join(dir, quarantined!), "utf8")).toBe(
        "{not valid json",
      );

      // A clean save after quarantine succeeds and can be loaded back.
      await store.save(new Map([["poll-1", pollState()]]));
      expect((await store.load()).has("poll-1")).toBe(true);

      // A valid JSON file with an unknown schema version is also kept aside.
      await writeFile(path, JSON.stringify({ version: 99, polls: {} }), {
        mode: 0o600,
      });
      expect((await store.load()).size).toBe(0);
      const afterVersion = await readdir(dir);
      expect(afterVersion).not.toContain("polls-user.json");
      expect(
        afterVersion.some((entry) =>
          entry.startsWith("polls-user.json.corrupt-"),
        ),
      ).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("writes an encrypted 0600 envelope atomically and round-trips the state", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ppipac-poll-store-"));
    try {
      const path = pollStateFilePath(dir, "alice/../bob");
      expect(path).not.toBeNull();
      expect(path).toBe(join(dir, "polls-alice____bob.json"));
      const store = new PollStateFileStore(path!, logger, TEST_KEY);
      const original = pollState("poll-1");
      await store.save(new Map([["poll-1", original]]));

      const info = await stat(path!);
      expect(info.mode & 0o777).toBe(0o600);
      const raw = await readFile(path!, "utf8");
      // No poll secret or ballot data leaks into the on-disk JSON.
      expect(raw).not.toContain("encKey");
      expect(raw).not.toContain("ballots");
      expect(raw).not.toContain("Lunch?");
      expect(raw).not.toContain(
        Buffer.from(original.encKey!).toString("base64"),
      );
      const envelope = JSON.parse(raw) as {
        version: number;
        format: string;
        cipher: string;
        kdf: string;
        nonce: string;
        ciphertext: string;
      };
      expect(envelope.version).toBe(2);
      expect(envelope.format).toBe("ppipac-poll-state");
      expect(envelope.cipher).toBe("aes-256-gcm");
      expect(envelope.kdf).toBe("hkdf-sha256");
      expect(envelope.nonce).not.toBe("");
      expect(envelope.ciphertext).not.toBe("");
      expect((await readdir(dir)).filter((entry) => entry.endsWith(".tmp"))).toEqual(
        [],
      );

      const loaded = await store.load();
      const restored = loaded.get("poll-1");
      expect(restored).toBeDefined();
      expect(restored?.encKey).toEqual(original.encKey);
      expect(restored?.ballots).toEqual(original.ballots);
      expect(restored?.voterNames).toEqual(original.voterNames);
      // Names survive because they are stored beside the ballots, not only in
      // the rebuilt voter list.
      expect(restored?.poll.voters).toEqual([
        { id: "15550002222@s.whatsapp.net", name: "Ada", options: ["opt-1"] },
      ]);
      expect(restored?.partial).toBe(true);
      expect(restored?.poll.question).toBe("Lunch?");

      // A second save replaces the file through a fresh temp file and keeps
      // the private mode.
      const updated = pollState("poll-1");
      updated.partial = false;
      updated.updatedAtMs = 1_700_000_200_000;
      await store.save(new Map([["poll-1", updated]]));
      const secondInfo = await stat(path!);
      expect(secondInfo.mode & 0o777).toBe(0o600);
      const second = await store.load();
      expect(second.get("poll-1")?.partial).toBe(false);
      expect(second.get("poll-1")?.updatedAtMs).toBe(1_700_000_200_000);
      expect((await readdir(dir)).filter((entry) => entry.endsWith(".tmp"))).toEqual(
        [],
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("migrates a legacy plaintext file to an encrypted envelope on load", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ppipac-poll-store-"));
    try {
      const path = join(dir, "polls-user.json");
      const legacy = {
        version: 1,
        updatedAt: new Date().toISOString(),
        polls: { "poll-1": serializePollState(pollState("poll-1")) },
      };
      await writeFile(path, `${JSON.stringify(legacy)}\n`, { mode: 0o600 });
      const store = new PollStateFileStore(path, logger, TEST_KEY);
      const loaded = await store.load();
      expect(loaded.has("poll-1")).toBe(true);
      expect(loaded.get("poll-1")?.encKey).toEqual(pollState().encKey);

      const raw = await readFile(path, "utf8");
      expect(raw).not.toContain("encKey");
      expect(raw).not.toContain("ballots");
      expect((JSON.parse(raw) as { version: number }).version).toBe(2);
      const info = await stat(path);
      expect(info.mode & 0o777).toBe(0o600);

      const reloaded = await store.load();
      expect(reloaded.has("poll-1")).toBe(true);
      expect(reloaded.get("poll-1")?.ballots).toEqual(pollState().ballots);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("quarantines a file that cannot be decrypted with the wrong key", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ppipac-poll-store-"));
    try {
      const path = join(dir, "polls-user.json");
      await new PollStateFileStore(path, logger, TEST_KEY).save(
        new Map([["poll-1", pollState()]]),
      );
      const wrong = new PollStateFileStore(path, logger, OTHER_KEY);
      expect((await wrong.load()).size).toBe(0);
      const entries = await readdir(dir);
      expect(entries).not.toContain("polls-user.json");
      const quarantined = entries.find((entry) =>
        entry.startsWith("polls-user.json.corrupt-"),
      );
      expect(quarantined).toBeDefined();

      // The store stays usable with the correct key after quarantine.
      await wrong.save(new Map([["poll-1", pollState()]]));
      expect((await wrong.load()).has("poll-1")).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("logs a clear warning when the directory is unwritable and keeps retrying", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ppipac-poll-store-"));
    try {
      const blocker = join(dir, "not-a-dir");
      await writeFile(blocker, "x");
      const path = join(blocker, "polls-user.json");
      const { warnings, logger: capturing } = captureWarnings();
      const store = new PollStateFileStore(path, capturing, TEST_KEY);

      expect((await store.load()).size).toBe(0);
      const unavailable = warnings.filter((entry) =>
        entry.message.includes("not writable"),
      );
      expect(unavailable).toHaveLength(1);
      expect(unavailable[0]?.message).toContain("stays in memory only");

      await expect(
        store.save(new Map([["poll-1", pollState()]])),
      ).rejects.toBeTruthy();
      expect(
        warnings.filter((entry) => entry.message.includes("not writable")),
      ).toHaveLength(1);

      // Once the blocker is gone, a retry succeeds without a restart.
      await rm(blocker);
      await store.save(new Map([["poll-1", pollState()]]));
      expect((await store.load()).has("poll-1")).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("rejects a failed save and keeps the queue usable for the retry", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ppipac-poll-store-"));
    try {
      const path = join(dir, "polls-user.json");
      // A directory at the destination makes the atomic rename fail.
      await mkdir(path);
      const store = new PollStateFileStore(path, logger, TEST_KEY);
      await expect(
        store.save(new Map([["poll-1", pollState()]])),
      ).rejects.toBeTruthy();

      await rm(path, { recursive: true, force: true });
      await store.save(new Map([["poll-1", pollState()]]));
      expect((await store.load()).has("poll-1")).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("persisted voter names", () => {
  const VOTER = "15550002222@s.whatsapp.net";

  it("seeds names from stored poll.voters before the optional voterNames map", () => {
    const base = pollState("poll-1");
    const legacy = serializePollState({
      ...base,
      voterNames: undefined,
      poll: {
        ...base.poll,
        voters: [
          {
            id: VOTER,
            name: "  Ada  ",
            options: ["opt-1"],
          },
        ],
      },
    });
    delete legacy.voterNames;
    const parsed = parsePersistedPollState("poll-1", legacy);
    expect(parsed?.voterNames?.get(VOTER)).toBe("Ada");
    expect(parsed?.poll.voters.find((voter) => voter.id === VOTER)?.name).toBe(
      "Ada",
    );

    const overridden = serializePollState({
      ...base,
      voterNames: new Map([[VOTER, "Override"]]),
    });
    const parsedOverride = parsePersistedPollState("poll-1", overridden);
    expect(parsedOverride?.voterNames?.get(VOTER)).toBe("Override");
    expect(
      parsedOverride?.poll.voters.find((voter) => voter.id === VOTER)?.name,
    ).toBe("Override");
  });
});

describe("mergePollStates voter names", () => {
  const VOTER = "15550002222@s.whatsapp.net";

  const copy = (
    updatedAtMs: number,
    name?: string,
  ): PollSessionState => {
    const state = pollState("poll-1");
    state.updatedAtMs = updatedAtMs;
    state.voterNames =
      name === undefined ? new Map() : new Map([[VOTER, name]]);
    state.poll = { ...state.poll, voters: [] };
    return state;
  };

  const mergedName = (state: PollSessionState) =>
    state.voterNames?.get(VOTER) ??
    state.poll.voters.find((voter) => voter.id === VOTER)?.name;

  it("lets a newer incoming name fill a blank stored name", () => {
    const current = copy(100, "   ");
    const incoming = copy(200, "Ada");
    expect(mergedName(mergePollStates(current, incoming))).toBe("Ada");
  });

  it("never blanks a stored non-blank name with a newer nameless copy", () => {
    const current = copy(100, "Ada");
    const incoming = copy(200);
    expect(mergedName(mergePollStates(current, incoming))).toBe("Ada");
  });

  it("keeps the fresher copy's name in both timestamp branches", () => {
    const freshCurrent = mergePollStates(
      copy(200, "Fresh"),
      copy(100, "Stale"),
    );
    expect(mergedName(freshCurrent)).toBe("Fresh");

    const freshIncoming = mergePollStates(
      copy(100, "Stale"),
      copy(200, "Fresh"),
    );
    expect(mergedName(freshIncoming)).toBe("Fresh");

    const sameTimestamp = mergePollStates(
      copy(100, "Old"),
      copy(100, "New"),
    );
    expect(mergedName(sameTimestamp)).toBe("New");
  });

  it("seeds names when there is no current copy", () => {
    const merged = mergePollStates(undefined, copy(100, "Ada"));
    expect(mergedName(merged)).toBe("Ada");
  });
});
