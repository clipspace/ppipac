import { describe, expect, it } from "vitest";
import type { Chat } from "@ppipac/contracts";

import {
  chatNotificationPatch,
  effectiveNotificationLevel,
  notificationLevelOf,
  planMuteResultNotice,
  shouldNotifyInApp,
  withNotificationLevel,
} from "./notification-level";
import { rollbackNotificationLevel } from "./notification-level-request";

function chat(overrides: Partial<Chat> = {}): Chat {
  return {
    id: "chat-1",
    title: "Alice",
    kind: "group",
    avatar_url: null,
    last_message_at: null,
    unread_count: 0,
    archived: false,
    muted: false,
    notification_level: "all",
    muted_until: null,
    snoozed_until: null,
    source: "whatsapp",
    last_message_preview: null,
    ...overrides,
  };
}

describe("notification levels", () => {
  it("falls back to the legacy muted boolean for older servers", () => {
    expect(notificationLevelOf({ notification_level: undefined, muted: false })).toBe("all");
    expect(notificationLevelOf({ notification_level: undefined, muted: true })).toBe("none");
    expect(notificationLevelOf({ notification_level: "mentions", muted: true })).toBe("mentions");
  });

  it("computes the effective level including muted_until", () => {
    const now = Date.parse("2026-12-23T12:00:00Z");
    expect(effectiveNotificationLevel(chat(), now)).toBe("all");
    expect(effectiveNotificationLevel(chat({ muted: true }), now)).toBe("none");
    expect(effectiveNotificationLevel(chat({ notification_level: "mentions" }), now)).toBe(
      "mentions",
    );
    expect(
      effectiveNotificationLevel(
        chat({ notification_level: "all", muted_until: "2026-12-23T12:05:00Z" }),
        now,
      ),
    ).toBe("none");
    expect(
      effectiveNotificationLevel(
        chat({ notification_level: "all", muted_until: "2026-12-23T11:55:00Z" }),
        now,
      ),
    ).toBe("all");
  });

  it("applies optimistic values without clobbering mentions", () => {
    const original = chat({ notification_level: "mentions", muted: false });
    expect(withNotificationLevel(original, "none")).toMatchObject({
      notification_level: "none",
      muted: true,
    });
    expect(withNotificationLevel(original, "all")).toMatchObject({
      notification_level: "all",
      muted: false,
      muted_until: null,
    });
    expect(original.notification_level).toBe("mentions");
  });

  it("sends notification_level plus the legacy muted flag", () => {
    expect(chatNotificationPatch("mentions")).toEqual({
      notification_level: "mentions",
      muted: false,
    });
    expect(chatNotificationPatch("none")).toEqual({
      notification_level: "none",
      muted: true,
    });
  });

  it("plans honest MuteResult hints", () => {
    expect(planMuteResultNotice("none", null)).toBeNull();
    expect(
      planMuteResultNotice("none", { applied: false, reason: "unsupported_source" }),
    ).toBeNull();
    expect(
      planMuteResultNotice("mentions", {
        applied: false,
        reason: "mentions_only_unsupported",
      }),
    ).toEqual({ key: "notifications.hint.mentionsOnlyLocal" });
    expect(
      planMuteResultNotice("all", { applied: false, reason: "bridge_error" }),
    ).toEqual({ key: "notifications.hint.bridgeError" });
    expect(
      planMuteResultNotice("mentions", {
        applied: true,
        platform_mode: "none",
      }),
    ).toEqual({ key: "notifications.hint.platformDiffers", mode: "none" });
  });

  it("rolls back only if the optimistic value is still current", () => {
    const original = chat();
    const optimistic = withNotificationLevel(original, "none");
    expect(rollbackNotificationLevel(optimistic, optimistic, original)).toEqual(
      original,
    );
    const newer = withNotificationLevel(original, "mentions");
    expect(rollbackNotificationLevel(newer, optimistic, original)).toBeNull();
  });
});

describe("in-app notification gate", () => {
  const now = Date.parse("2026-12-23T12:00:00Z");
  const baseMessage = {
    direction: "incoming" as const,
    text: "hello",
    mentions: null,
    raw_metadata: null,
  };

  it("suppresses none, muted_until and snoozed chats", () => {
    expect(
      shouldNotifyInApp(chat({ notification_level: "none" }), baseMessage, {}, now),
    ).toBe(false);
    expect(
      shouldNotifyInApp(
        chat({ muted_until: "2026-12-23T12:10:00Z" }),
        baseMessage,
        {},
        now,
      ),
    ).toBe(false);
    expect(
      shouldNotifyInApp(
        chat({ snoozed_until: "2026-12-23T12:10:00Z" }),
        baseMessage,
        {},
        now,
      ),
    ).toBe(false);
    expect(
      shouldNotifyInApp(chat(), { ...baseMessage, direction: "outgoing" }, {}, now),
    ).toBe(false);
  });

  it("allows everything on all level", () => {
    expect(shouldNotifyInApp(chat(), baseMessage, {}, now)).toBe(true);
  });

  it("mentions-only allows direct chats and self/all mentions only", () => {
    const mentions = chat({ notification_level: "mentions" });
    expect(shouldNotifyInApp(mentions, baseMessage, { username: "ann" }, now)).toBe(false);
    expect(
      shouldNotifyInApp(mentions, { ...baseMessage, text: "hi @ann" }, { username: "ann" }, now),
    ).toBe(true);
    expect(
      shouldNotifyInApp(mentions, { ...baseMessage, text: "hi @anna" }, { username: "ann" }, now),
    ).toBe(false);
    expect(
      shouldNotifyInApp(mentions, { ...baseMessage, text: "hey @all" }, { username: "ann" }, now),
    ).toBe(true);
    expect(
      shouldNotifyInApp(
        mentions,
        { ...baseMessage, raw_metadata: { mention_all: true } },
        { username: "ann" },
        now,
      ),
    ).toBe(true);
    expect(
      shouldNotifyInApp(
        mentions,
        {
          ...baseMessage,
          mentions: [{ token: "420777123456", name: "Ann" }],
        },
        { ids: ["420777123456@s.whatsapp.net"] },
        now,
      ),
    ).toBe(true);
    expect(
      shouldNotifyInApp(chat({ kind: "direct", notification_level: "mentions" }), baseMessage, {}, now),
    ).toBe(true);
  });
});
