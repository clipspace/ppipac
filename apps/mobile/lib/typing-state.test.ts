import { describe, expect, it } from "vitest";

import {
  activeTypingUsers,
  applyTypingEvent,
  clearAllTyping,
  clearChatTyping,
  hasTypingUsers,
  pruneExpiredTyping,
  startTyping,
  stopTyping,
  TYPING_TTL_MS,
  TYPING_VISIBLE_MS,
  type TypingStateMap,
} from "./typing-state";

const EMPTY_STATE: TypingStateMap = {};

describe("typing state reducer", () => {
  const chatA = "chat-a";
  const chatB = "chat-b";
  const alice = "alice";
  const bob = "bob";
  const self = "me";

  it("tracks multiple typers in one chat and keeps them ordered by start", () => {
    let state: TypingStateMap = {};
    state = startTyping(state, chatA, bob, 1_005);
    state = startTyping(state, chatA, alice, 1_000);
    expect(activeTypingUsers(state, chatA, 1_100)).toEqual([
      { user_id: alice, at: 1_000 },
      { user_id: bob, at: 1_005 },
    ]);
    expect(hasTypingUsers(state, chatA, 1_100)).toBe(true);
  });

  it("refreshes the timestamp of an existing typer without losing others", () => {
    let state: TypingStateMap = {};
    state = startTyping(state, chatA, alice, 1_000);
    state = startTyping(state, chatA, bob, 1_000);
    state = startTyping(state, chatA, alice, 3_000);
    expect(activeTypingUsers(state, chatA, 3_500)).toEqual([
      { user_id: bob, at: 1_000 },
      { user_id: alice, at: 3_000 },
    ]);
  });

  it("stops only the named typer and drops an empty chat bucket", () => {
    let state: TypingStateMap = {};
    state = startTyping(state, chatA, alice, 1_000);
    state = startTyping(state, chatA, bob, 1_000);
    state = stopTyping(state, chatA, alice);
    expect(activeTypingUsers(state, chatA, 1_100)).toEqual([
      { user_id: bob, at: 1_000 },
    ]);
    state = stopTyping(state, chatA, bob);
    expect(state).toEqual({});
    expect(activeTypingUsers(state, chatA, 1_100)).toEqual([]);
  });

  it("ignores a stop for someone who is not typing", () => {
    const state = startTyping({}, chatA, alice, 1_000);
    expect(stopTyping(state, chatA, bob)).toBe(state);
    expect(stopTyping(state, "missing-chat", alice)).toBe(state);
  });

  it("isolates chats that share the same user id or have different typers", () => {
    let state: TypingStateMap = {};
    state = startTyping(state, chatA, alice, 1_000);
    state = startTyping(state, chatB, alice, 2_000);
    state = startTyping(state, chatB, bob, 2_100);
    expect(activeTypingUsers(state, chatA, 2_200)).toEqual([
      { user_id: alice, at: 1_000 },
    ]);
    expect(activeTypingUsers(state, chatB, 2_200)).toEqual([
      { user_id: alice, at: 2_000 },
      { user_id: bob, at: 2_100 },
    ]);
    const stopped = stopTyping(state, chatA, alice);
    expect(activeTypingUsers(stopped, chatA, 2_200)).toEqual([]);
    expect(activeTypingUsers(stopped, chatB, 2_200)).toHaveLength(2);
  });

  it("expires entries after the 5s TTL / 6s visible window", () => {
    expect(TYPING_TTL_MS).toBe(5_000);
    expect(TYPING_VISIBLE_MS).toBe(6_000);
    const state = startTyping({}, chatA, alice, 10_000);
    expect(activeTypingUsers(state, chatA, 15_999)).toEqual([
      { user_id: alice, at: 10_000 },
    ]);
    // Boundary: at exactly 6s the old `now - at < 6000` guard hides it.
    expect(activeTypingUsers(state, chatA, 16_000)).toEqual([]);
    expect(hasTypingUsers(state, chatA, 16_000)).toBe(false);
  });

  it("prunes only stale entries and keeps fresh ones", () => {
    let state: TypingStateMap = {};
    state = startTyping(state, chatA, alice, 1_000);
    state = startTyping(state, chatA, bob, 8_000);
    state = startTyping(state, chatB, alice, 1_000);
    const pruned = pruneExpiredTyping(state, 9_000);
    expect(activeTypingUsers(pruned, chatA, 9_000)).toEqual([
      { user_id: bob, at: 8_000 },
    ]);
    expect(activeTypingUsers(pruned, chatB, 9_000)).toEqual([]);
    // Nothing stale: same reference so React state does not churn.
    expect(pruneExpiredTyping(pruned, 9_000)).toBe(pruned);
  });

  it("clears one chat without touching the other, and clears all on leave", () => {
    let state: TypingStateMap = {};
    state = startTyping(state, chatA, alice, 1_000);
    state = startTyping(state, chatB, bob, 1_000);
    const cleared = clearChatTyping(state, chatA);
    expect(activeTypingUsers(cleared, chatA, 1_100)).toEqual([]);
    expect(activeTypingUsers(cleared, chatB, 1_100)).toHaveLength(1);
    expect(clearChatTyping(cleared, chatA)).toBe(cleared);
    expect(clearAllTyping(cleared)).toEqual({});
    const empty: TypingStateMap = {};
    expect(clearAllTyping(empty)).toBe(empty);
  });

  it("applies websocket events, filters our own user, and validates ids", () => {
    let state: TypingStateMap = EMPTY_STATE;
    state = applyTypingEvent(
      state,
      { chat_id: chatA, user_id: self, is_typing: true },
      { selfUserId: self, now: 1_000 },
    );
    expect(state).toBe(EMPTY_STATE);
    state = applyTypingEvent(
      state,
      { chat_id: chatA, user_id: ` ${alice} `, is_typing: true },
      { selfUserId: self, now: 2_000 },
    );
    expect(activeTypingUsers(state, chatA, 2_100)).toEqual([
      { user_id: alice, at: 2_000 },
    ]);
    state = applyTypingEvent(
      state,
      { chat_id: chatA, user_id: alice, is_typing: false },
      { selfUserId: self, now: 2_500 },
    );
    expect(activeTypingUsers(state, chatA, 2_600)).toEqual([]);
    const before = state;
    expect(
      applyTypingEvent(
        state,
        { chat_id: "", user_id: alice, is_typing: true },
        { selfUserId: self, now: 3_000 },
      ),
    ).toBe(before);
    expect(
      applyTypingEvent(
        state,
        { chat_id: chatA, user_id: "  ", is_typing: true },
        { selfUserId: self, now: 3_000 },
      ),
    ).toBe(before);
    expect(
      applyTypingEvent(
        state,
        { chat_id: chatA, user_id: self, is_typing: true },
        { selfUserId: self, now: 3_000 },
      ),
    ).toBe(before);
    expect(applyTypingEvent(state, null, { selfUserId: self, now: 3_000 })).toBe(
      before,
    );
  });

  it("does not mutate the previous state object", () => {
    const initial: TypingStateMap = {};
    const next = startTyping(initial, chatA, alice, 1_000);
    expect(initial).toEqual({});
    expect(next).not.toBe(initial);
    const stopped = stopTyping(next, chatA, alice);
    expect(next).toEqual({ [chatA]: { [alice]: { user_id: alice, at: 1_000 } } });
    expect(stopped).toEqual({});
  });
});
