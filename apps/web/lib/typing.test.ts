import { describe, expect, it } from "vitest";

import { dictionaries, SUPPORTED_LOCALES, translate } from "@/lib/i18n";
import {
  applyTypingEvent,
  pruneTyping,
  TYPING_TTL_MS,
  typingLabel,
  typingUsersList,
  type TypingState,
} from "@/lib/typing";

describe("typing reducer", () => {
  it("adds one participant with a receive time and name", () => {
    const next = applyTypingEvent(
      {},
      { user_id: "alice", is_typing: true },
      { now: 1000, name: "Alice" },
    );
    expect(next).toEqual({ alice: { at: 1000, name: "Alice" } });
  });

  it("refreshes the expiry timestamp and keeps an existing name", () => {
    const first = applyTypingEvent(
      {},
      { user_id: "alice", is_typing: true },
      { now: 1000, name: "Alice" },
    );
    const second = applyTypingEvent(
      first,
      { user_id: "alice", is_typing: true },
      { now: 2500 },
    );
    expect(second).toEqual({ alice: { at: 2500, name: "Alice" } });
  });

  it("removes a participant on stop", () => {
    const first = applyTypingEvent(
      {},
      { user_id: "alice", is_typing: true },
      { now: 1000, name: "Alice" },
    );
    expect(
      applyTypingEvent(
        first,
        { user_id: "alice", is_typing: false },
        { now: 2000 },
      ),
    ).toEqual({});
  });

  it("ignores the signed-in user and blank ids", () => {
    const state: TypingState = {};
    expect(
      applyTypingEvent(
        state,
        { user_id: "me", is_typing: true },
        { selfId: "me", now: 1000 },
      ),
    ).toBe(state);
    expect(
      applyTypingEvent(state, { user_id: "  ", is_typing: true }, { now: 1000 }),
    ).toBe(state);
  });

  it("prunes only expired users and preserves identity when unchanged", () => {
    const state = {
      alice: { at: 1000, name: "Alice" },
      bob: { at: 4000, name: "Bob" },
    };
    expect(pruneTyping(state, 3000, TYPING_TTL_MS)).toBe(state);
    expect(pruneTyping(state, 6000, TYPING_TTL_MS)).toEqual({
      bob: { at: 4000, name: "Bob" },
    });
  });

  it("lists active users oldest first and filters expired entries", () => {
    const state = {
      bob: { at: 2000, name: "Bob" },
      alice: { at: 1000, name: " Alice " },
      old: { at: 0, name: "Old" },
    };
    expect(typingUsersList(state, 5005)).toEqual([
      { id: "alice", name: "Alice" },
      { id: "bob", name: "Bob" },
    ]);
  });
});

describe("typing label formatting", () => {
  it("returns null with no typers", () => {
    expect(typingLabel([])).toBeNull();
  });

  it("formats one named, one unnamed and two named typers", () => {
    expect(typingLabel([{ id: "a", name: "Alice" }])).toEqual({
      key: "chat.typingOne",
      params: { name: "Alice" },
    });
    expect(typingLabel([{ id: "a", name: "  " }])).toEqual({
      key: "chat.typing",
    });
    expect(
      typingLabel([
        { id: "a", name: "Alice" },
        { id: "b", name: "Bob" },
      ]),
    ).toEqual({
      key: "chat.typingTwo",
      params: { first: "Alice", second: "Bob" },
    });
  });

  it("collapses three or more and incomplete pairs to a count", () => {
    expect(
      typingLabel([
        { id: "a", name: "Alice" },
        { id: "b", name: null },
      ]),
    ).toEqual({ key: "chat.typingMany", params: { count: 2 } });
    expect(
      typingLabel([
        { id: "a", name: "Alice" },
        { id: "b", name: "Bob" },
        { id: "c", name: "Carol" },
      ]),
    ).toEqual({ key: "chat.typingMany", params: { count: 3 } });
  });

  it("ships the typing keys in every locale with Czech translations", () => {
    const keys = [
      "chat.typing",
      "chat.typingOne",
      "chat.typingTwo",
      "chat.typingMany",
    ] as const;
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of keys) {
        expect(dictionaries[locale][key]?.trim(), `${locale} ${key}`).toBeTruthy();
      }
    }
    expect(dictionaries.cs["chat.typingOne"]).not.toBe(
      dictionaries.en["chat.typingOne"],
    );
    expect(
      translate("cs", "chat.typingTwo", { first: "Jan", second: "Eva" }),
    ).toContain("Jan");
    expect(translate("en", "chat.typingMany", { count: 4 })).toContain("4");
  });
});
