import { describe, expect, it } from "vitest";
import type { Chat } from "@ppipac/contracts";

import {
  chatNotificationPatch,
  effectiveNotificationLevel,
  notificationLevelOf,
  planMuteResultNotice,
  resolveNotificationLevelResponse,
  shouldNotifyInApp,
  withNotificationLevel,
} from "./notification-level";
import {
  MuteRequestCoordinator,
  rollbackNotificationLevel,
} from "./notification-level-request";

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

  it("expires a platform-derived none back to all but keeps local none and mentions", () => {
    const now = Date.parse("2026-12-23T12:00:00Z");
    expect(
      effectiveNotificationLevel(
        chat({
          notification_level: "none",
          muted: false,
          muted_until: "2026-12-23T11:55:00Z",
        }),
        now,
      ),
    ).toBe("all");
    expect(
      effectiveNotificationLevel(
        chat({
          notification_level: "none",
          muted: false,
          muted_until: "2026-12-23T12:05:00Z",
        }),
        now,
      ),
    ).toBe("none");
    expect(
      effectiveNotificationLevel(
        chat({
          notification_level: "none",
          muted: false,
          muted_until: null,
        }),
        now,
      ),
    ).toBe("none");
    expect(
      effectiveNotificationLevel(
        chat({
          notification_level: "none",
          muted: true,
          muted_until: "2026-12-23T11:55:00Z",
        }),
        now,
      ),
    ).toBe("none");
    expect(
      effectiveNotificationLevel(
        chat({
          notification_level: "mentions",
          muted: false,
          muted_until: "2026-12-23T11:55:00Z",
        }),
        now,
      ),
    ).toBe("mentions");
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

  it("honestly reverts mentions on an older server without notification_level", () => {
    const oldResponse = {
      ...chat({ muted: false }),
      notification_level: undefined,
    };
    const resolved = resolveNotificationLevelResponse("mentions", oldResponse);
    expect(resolved.updated.notification_level).toBe("all");
    expect(resolved.updated.muted).toBe(false);
    expect(resolved.notice).toEqual({
      key: "notifications.hint.mentionsOnlyLocal",
    });

    const noneResolved = resolveNotificationLevelResponse("none", {
      ...chat({ muted: true }),
      notification_level: undefined,
    });
    expect(noneResolved.updated.notification_level).toBe("none");
    expect(noneResolved.notice).toBeNull();
    expect(resolved.updated).not.toHaveProperty("mute_result");

    const newResponse = {
      ...chat({ notification_level: "mentions", muted: false }),
      mute_result: null,
    };
    const nextResolved = resolveNotificationLevelResponse("mentions", newResponse);
    expect(nextResolved.updated.notification_level).toBe("mentions");
    expect(nextResolved.updated).not.toHaveProperty("mute_result");
    expect(nextResolved.notice).toBeNull();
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

  it("rolls back only notification fields so newer chat updates survive", () => {
    const original = chat({ unread_count: 0, muted_until: null });
    const optimistic = withNotificationLevel(original, "none");
    const newer = {
      ...optimistic,
      unread_count: 4,
      last_message_at: "2026-12-23T12:01:00Z",
      snoozed_until: "2026-12-23T13:00:00Z",
    };
    expect(rollbackNotificationLevel(newer, optimistic, original)).toEqual({
      ...newer,
      notification_level: "all",
      muted: false,
      muted_until: null,
    });
  });
});

describe("MuteRequestCoordinator", () => {
  it("tracks the active request and ignores stale epochs after reset", () => {
    const coordinator = new MuteRequestCoordinator();
    const first = coordinator.start(chat(), "none");
    expect(first.optimistic.notification_level).toBe("none");
    expect(coordinator.isCurrent(first, "chat-1")).toBe(true);
    coordinator.reset();
    expect(coordinator.isCurrent(first, "chat-1")).toBe(false);
    expect(coordinator.finish(first, "chat-1")).toBe(false);
    const second = coordinator.start(chat(), "mentions");
    expect(second.token).not.toBe(first.token);
    expect(second.epoch).not.toBe(first.epoch);
    expect(coordinator.isCurrent(second, "chat-1")).toBe(true);
    expect(coordinator.finish(second, "chat-1")).toBe(true);
    expect(coordinator.isCurrent(second, "chat-1")).toBe(false);
  });

  it("supersedes an earlier request and treats a chat switch or close as stale", () => {
    const coordinator = new MuteRequestCoordinator();
    const first = coordinator.start(chat(), "none");
    const second = coordinator.start(chat(), "mentions");
    expect(coordinator.finish(first, "chat-1")).toBe(false);
    expect(coordinator.isCurrent(second, "chat-1")).toBe(true);
    expect(coordinator.isCurrent(second, null)).toBe(false);
    expect(coordinator.isCurrent(second, "chat-2")).toBe(false);
    expect(coordinator.finish(second, null)).toBe(false);
    expect(coordinator.finish(second, "chat-1")).toBe(true);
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

  it("mirrors provider/email/URL boundaries and case-insensitive @all", () => {
    const mentions = chat({ notification_level: "mentions" });
    for (const text of ["@ALL", "@Everyone", "@here", "@channel", "(@all)!", "@ann."]) {
      expect(shouldNotifyInApp(mentions, { ...baseMessage, text }, { username: "ann" }, now), text).toBe(true);
    }
    for (const text of [
      "@allx",
      "@ann-bot",
      "@ann.com",
      "ann@example.com",
      "https://x/@ann",
      "x@ann",
    ]) {
      expect(shouldNotifyInApp(mentions, { ...baseMessage, text }, { username: "ann" }, now), text).toBe(false);
    }
  });

  it("checks poll text for mentions and keeps snoozed direct chats quiet", () => {
    const mentions = chat({ notification_level: "mentions" });
    expect(
      shouldNotifyInApp(
        mentions,
        {
          ...baseMessage,
          text: null,
          poll: { question: "Lunch with @ann?", options: [{ text: "Pizza" }] },
        },
        { username: "ann" },
        now,
      ),
    ).toBe(true);
    expect(
      shouldNotifyInApp(
        mentions,
        { ...baseMessage, text: null, poll: { question: "Lunch?", options: [] } },
        { username: "ann" },
        now,
      ),
    ).toBe(false);
    expect(
      shouldNotifyInApp(
        chat({
          kind: "direct",
          notification_level: "all",
          snoozed_until: "2026-12-23T12:10:00Z",
        }),
        baseMessage,
        { username: "ann" },
        now,
      ),
    ).toBe(false);
  });
});
