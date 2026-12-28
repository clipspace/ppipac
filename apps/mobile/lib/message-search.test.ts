import { describe, expect, it } from "vitest";

import { mergeSearchMessages, messageMatchesQuery } from "./message-search";
import type { BetaMessage } from "./types";

function message(
  id: string,
  timestamp: string,
  overrides: Partial<BetaMessage> = {},
): BetaMessage {
  return {
    id,
    chat_id: "chat-1",
    sender_id: "sender-1",
    sender_name: "Alice",
    direction: "incoming",
    kind: "text",
    text: "hello world",
    timestamp,
    ...overrides,
  } as BetaMessage;
}

describe("in-chat message search", () => {
  it("matches text, sender name, transcript and snippet case-insensitively", () => {
    const target = message("m1", "2026-01-01T10:00:00.000Z", {
      text: "Budget for Friday",
      sender_name: "Marie Nováková",
      transcript: "voice note about lunch",
    });
    expect(messageMatchesQuery(target, "BUDGET")).toBe(true);
    expect(messageMatchesQuery(target, "nová")).toBe(true);
    expect(messageMatchesQuery(target, "novakova")).toBe(true);
    expect(messageMatchesQuery(target, "MARIE NOVAKOVA")).toBe(true);
    expect(messageMatchesQuery(target, "lunch")).toBe(true);
    expect(messageMatchesQuery(target, "lunch", "cropped lunch preview")).toBe(
      true,
    );
    expect(messageMatchesQuery(target, "snippet only", "snippet only")).toBe(
      true,
    );
    expect(messageMatchesQuery(target, "zzz")).toBe(false);
    expect(messageMatchesQuery(target, "   ")).toBe(true);
  });

  it("folds diacritics in message text and snippets", () => {
    const target = message("m1", "2026-01-01T10:00:00.000Z", {
      text: "Příliš žluťoučký kůň",
    });
    expect(messageMatchesQuery(target, "prilis zlutoucky kun")).toBe(true);
    expect(messageMatchesQuery(target, "Zlutoucky", "Kůň v ohradě")).toBe(true);
  });

  it("merges local and server hits, dedupes by id and keeps local entries", () => {
    const local = message("m1", "2026-01-01T10:00:00.000Z", {
      text: "local copy",
    });
    const serverDuplicate = message("m1", "2026-01-01T10:00:00.000Z", {
      text: "server copy",
    });
    const remote = message("m2", "2026-01-02T10:00:00.000Z", {
      text: "older remote",
    });
    const merged = mergeSearchMessages([local], [serverDuplicate, remote]);
    expect(merged.map((item) => item.id)).toEqual(["m2", "m1"]);
    expect(merged.find((item) => item.id === "m1")?.text).toBe("local copy");
  });

  it("orders newest-first and breaks timestamp ties by id", () => {
    const older = message("b", "2026-01-01T10:00:00.000Z");
    const sameTimeA = message("a", "2026-01-01T11:00:00.000Z");
    const sameTimeC = message("c", "2026-01-01T11:00:00.000Z");
    const newest = message("d", "2026-01-01T12:00:00.000Z");
    expect(
      mergeSearchMessages([], [older, sameTimeC, newest, sameTimeA]).map(
        (item) => item.id,
      ),
    ).toEqual(["d", "a", "c", "b"]);
  });

  it("dedupes duplicate ids inside the local list too", () => {
    const first = message("m1", "2026-01-01T10:00:00.000Z", {
      text: "first",
    });
    const second = message("m1", "2026-01-01T10:00:00.000Z", {
      text: "second",
    });
    expect(mergeSearchMessages([first, second], [])[0]?.text).toBe("first");
  });
});
