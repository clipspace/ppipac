import { describe, expect, it } from "vitest";

import {
  classifyInstagramActionLogActivity,
  instagramActionLogDedupeKey,
  instagramActionLogText,
  isGenericInstagramActionLogText,
  normalizeInstagramActionLogText,
  parseInstagramActionLog,
} from "../src/instagram-user/action-log.js";

describe("Instagram action_log helpers", () => {
  it("trims and collapses whitespace in descriptions", () => {
    expect(normalizeInstagramActionLogText("  Alice   joined\n the group  ")).toBe(
      "Alice joined the group",
    );
    expect(normalizeInstagramActionLogText("   \n\t ")).toBeNull();
    expect(normalizeInstagramActionLogText(undefined)).toBeNull();
  });

  it("treats empty and generic Chat updated placeholders as generic", () => {
    for (const text of [
      "Chat updated.",
      "Chat updated",
      "  chat updated  ",
      "CHAT UPDATED!",
      "Thread updated.",
      "Conversation updated...",
      "chat settings updated:",
    ]) {
      expect(isGenericInstagramActionLogText(text), text).toBe(true);
    }
    expect(isGenericInstagramActionLogText("Alice joined the group")).toBe(false);
  });

  it("reads action_log descriptions and ignores missing ones", () => {
    expect(instagramActionLogText({ action_log: { description: " hi " } })).toBe(
      "hi",
    );
    expect(instagramActionLogText({ action_log: { description: "  " } })).toBeNull();
    expect(instagramActionLogText({ action_log: {} })).toBeNull();
    expect(instagramActionLogText({})).toBeNull();
  });

  it("classifies meaningful activity descriptions", () => {
    expect(classifyInstagramActionLogActivity("Alice joined the group")).toBe(
      "member_joined",
    );
    expect(classifyInstagramActionLogActivity("Bob added Alice to the chat")).toBe(
      "member_added",
    );
    expect(classifyInstagramActionLogActivity("Alice left the chat")).toBe(
      "member_left",
    );
    expect(classifyInstagramActionLogActivity("You changed the group name")).toBe(
      "title_changed",
    );
    expect(classifyInstagramActionLogActivity("You changed the group photo")).toBe(
      "photo_changed",
    );
    expect(
      classifyInstagramActionLogActivity("You changed the disappearing message timer"),
    ).toBe("disappearing_timer_changed");
    expect(classifyInstagramActionLogActivity("You pinned a message")).toBe(
      "pinned",
    );
    expect(classifyInstagramActionLogActivity("You changed the chat theme")).toBe(
      "theme_changed",
    );
    expect(classifyInstagramActionLogActivity("Video call started")).toBe("call");
    expect(classifyInstagramActionLogActivity("Something else happened")).toBe(
      "other",
    );
  });

  it("parses action ids, actors, targets, and metadata", () => {
    const parsed = parseInstagramActionLog({
      action_log: {
        description: "  Alice joined the group  ",
        action_id: "act-1",
        actor_id: 7,
        target_user_ids: ["99", 100],
      },
    });
    expect(parsed).toEqual({
      text: "Alice joined the group",
      actionId: "act-1",
      activityType: "member_joined",
      actorIds: ["7"],
      targetIds: ["99", "100"],
    });
  });

  it("builds a stable dedupe key per thread, action id or timestamp, and text", () => {
    const byId = instagramActionLogDedupeKey({
      threadId: "t1",
      itemId: "item-a",
      actionId: "act-1",
      timestamp: 1700000001000000,
      text: "Alice joined the group",
    });
    expect(
      instagramActionLogDedupeKey({
        threadId: "t1",
        itemId: "item-b",
        actionId: "act-1",
        timestamp: 1700000002000000,
        text: "alice  joined the group",
      }),
    ).toBe(byId);
    expect(
      instagramActionLogDedupeKey({
        threadId: "t2",
        itemId: "item-a",
        actionId: "act-1",
        timestamp: 1700000001000000,
        text: "Alice joined the group",
      }),
    ).not.toBe(byId);

    const byTimestamp = instagramActionLogDedupeKey({
      threadId: "t1",
      itemId: "item-a",
      actionId: null,
      timestamp: "1700000001000000",
      text: "You pinned a message",
    });
    expect(
      instagramActionLogDedupeKey({
        threadId: "t1",
        itemId: "item-z",
        actionId: null,
        timestamp: "1700000001000000",
        text: "You pinned a message",
      }),
    ).toBe(byTimestamp);
  });
});
