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
  pollStateFilePath,
  type PollSessionState,
} from "../src/whatsapp/poll-state.js";

const logger: LoggerLike = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => logger,
};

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
    updatedAtMs: 1_700_000_100_000,
  };
}

describe("poll state file store", () => {
  it("quarantines corrupt JSON and unsupported versions instead of overwriting them", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ppipac-poll-store-"));
    try {
      const path = join(dir, "polls-user.json");
      await writeFile(path, "{not valid json", { mode: 0o600 });
      const store = new PollStateFileStore(path, logger);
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

  it("writes atomically with 0600 permissions and leaves no temp files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ppipac-poll-store-"));
    try {
      const path = pollStateFilePath(dir, "alice/../bob");
      expect(path).not.toBeNull();
      expect(path).toBe(join(dir, "polls-alice____bob.json"));
      const store = new PollStateFileStore(path!, logger);
      await store.save(new Map([["poll-1", pollState("poll-1")]]));

      const info = await stat(path!);
      expect(info.mode & 0o777).toBe(0o600);
      const first = JSON.parse(await readFile(path!, "utf8")) as {
        version: number;
        polls: Record<string, { messageId: string }>;
      };
      expect(first.version).toBe(1);
      expect(first.polls["poll-1"]?.messageId).toBe("poll-1");
      expect((await readdir(dir)).filter((entry) => entry.endsWith(".tmp"))).toEqual(
        [],
      );

      // A second save replaces the file through a fresh temp file and keeps
      // the private mode.
      const updated = pollState("poll-1");
      updated.partial = false;
      updated.updatedAtMs = 1_700_000_200_000;
      await store.save(new Map([["poll-1", updated]]));
      const secondInfo = await stat(path!);
      expect(secondInfo.mode & 0o777).toBe(0o600);
      const second = JSON.parse(await readFile(path!, "utf8")) as {
        polls: Record<string, { partial: boolean; updatedAtMs: number }>;
      };
      expect(second.polls["poll-1"]?.partial).toBe(false);
      expect(second.polls["poll-1"]?.updatedAtMs).toBe(1_700_000_200_000);
      expect((await readdir(dir)).filter((entry) => entry.endsWith(".tmp"))).toEqual(
        [],
      );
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
      const store = new PollStateFileStore(path, logger);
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
