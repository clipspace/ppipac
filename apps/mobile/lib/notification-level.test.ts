import { describe, expect, it } from "vitest";

import { normalizeChat } from "./beta";
import {
  chatNotificationPatch,
  effectiveNotificationLevel,
  isNotificationLevel,
  notificationLevelHintKey,
  notificationLevelLabelKey,
  notificationLevelOf,
  NOTIFICATION_LEVELS,
  planMuteResultNotice,
  shouldNotifyInApp,
  withNotificationLevel,
} from "./notification-level";
import type { BetaChat, BetaMessage, Poll } from "./types";

function chat(overrides: Partial<BetaChat> = {}): BetaChat {
  return {
    id: "c1",
    title: "Chat",
    kind: "group",
    avatar_url: null,
    last_message_at: null,
    unread_count: 0,
    archived: false,
    muted: false,
    source: "whatsapp",
    last_message_preview: null,
    account_id: "acc1",
    ...overrides,
  };
}

function message(overrides: Partial<BetaMessage> = {}): BetaMessage {
  return {
    id: "m1",
    chat_id: "c1",
    sender_id: "u2",
    direction: "incoming",
    kind: "text",
    text: "hello",
    media: null,
    timestamp: "2026-12-23T10:00:00.000Z",
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: false,
    viewed_at: null,
    reply_to: null,
    reactions: [],
    status: "sent",
    raw_metadata: null,
    ...overrides,
  };
}

function poll(overrides: Partial<Poll> = {}): Poll {
  return {
    id: "p1",
    question: "Lunch?",
    options: [
      { id: "a", text: "Pizza" },
      { id: "b", text: "Soup" },
    ],
    multiple: false,
    anonymous: false,
    expires_at: null,
    closed: false,
    native: false,
    votes: [],
    totals: [],
    ...overrides,
  };
}

const ALICE = { username: "alice", ids: ["+420777123456"], names: ["Alice A"] };

describe("notification level helpers", () => {
  it("recognizes only the three levels", () => {
    for (const level of NOTIFICATION_LEVELS) {
      expect(isNotificationLevel(level)).toBe(true);
    }
    expect(isNotificationLevel("loud")).toBe(false);
    expect(isNotificationLevel(undefined)).toBe(false);
    expect(isNotificationLevel(1)).toBe(false);
  });

  it("falls back to the legacy muted boolean when the server omits the level", () => {
    expect(notificationLevelOf(chat({ muted: true }))).toBe("none");
    expect(notificationLevelOf(chat({ muted: false }))).toBe("all");
    expect(notificationLevelOf(chat({ muted: false, notification_level: "mentions" }))).toBe(
      "mentions",
    );
    expect(notificationLevelOf(chat({ muted: true, notification_level: "mentions" }))).toBe(
      "mentions",
    );
  });

  it("computes the effective level with network mutes", () => {
    const now = Date.parse("2026-12-23T12:00:00.000Z");
    expect(effectiveNotificationLevel(chat({ notification_level: "none" }), now)).toBe(
      "none",
    );
    expect(
      effectiveNotificationLevel(
        chat({ notification_level: "mentions", muted_until: "2026-12-24T00:00:00.000Z" }),
        now,
      ),
    ).toBe("mentions");
    expect(
      effectiveNotificationLevel(
        chat({ notification_level: "all", muted: true }),
        now,
      ),
    ).toBe("none");
    expect(
      effectiveNotificationLevel(
        chat({ notification_level: "all", muted_until: "2026-12-24T00:00:00.000Z" }),
        now,
      ),
    ).toBe("none");
    expect(
      effectiveNotificationLevel(
        chat({ notification_level: "all", muted_until: "2026-12-22T00:00:00.000Z" }),
        now,
      ),
    ).toBe("all");
  });

  it("builds an optimistic chat: all clears the network mute, none mutes, mentions stays unmuted", () => {
    const base = chat({
      notification_level: "all",
      muted_until: "2026-12-24T00:00:00.000Z",
      muted: true,
    });
    const all = withNotificationLevel(base, "all");
    expect(all.notification_level).toBe("all");
    expect(all.muted).toBe(false);
    expect(all.muted_until).toBeNull();
    const none = withNotificationLevel(base, "none");
    expect(none.notification_level).toBe("none");
    expect(none.muted).toBe(true);
    const mentions = withNotificationLevel(base, "mentions");
    expect(mentions.notification_level).toBe("mentions");
    expect(mentions.muted).toBe(false);
    expect(mentions.muted_until).toBe("2026-12-24T00:00:00.000Z");
  });

  it("maps every level to localized sheet copy keys", () => {
    for (const level of NOTIFICATION_LEVELS) {
      expect(notificationLevelLabelKey(level)).toMatch(/^notifications\.level/);
      expect(notificationLevelHintKey(level)).toMatch(/^notifications\.level.*Hint$/);
    }
  });
});

describe("normalizeChat notification level", () => {
  it("preserves a valid level and strips the transport-only mute_result", () => {
    const normalized = normalizeChat({
      id: "c1",
      title: "Ada",
      muted: false,
      notification_level: "mentions",
      mute_result: { applied: false, reason: "mentions_only_unsupported" },
      custom_future_field: "kept",
    });
    expect(normalized?.notification_level).toBe("mentions");
    expect(normalized?.muted).toBe(false);
    expect((
      normalized as unknown as Record<string, unknown>
    ).mute_result).toBeUndefined();
    expect((
      normalized as unknown as Record<string, unknown>
    ).custom_future_field).toBe("kept");
  });

  it("derives the fallback from muted for older servers", () => {
    expect(normalizeChat({ id: "c1", title: "A", muted: true })?.notification_level).toBe(
      "none",
    );
    expect(normalizeChat({ id: "c1", title: "B", muted: false })?.notification_level).toBe(
      "all",
    );
    expect(
      normalizeChat({ id: "c1", title: "C", muted: false, notification_level: "loud" })
        ?.notification_level,
    ).toBe("all");
  });
});

describe("mute_result hint mapping", () => {
  it("stays quiet for null and expected local-only unsupported_source", () => {
    expect(planMuteResultNotice("none", null)).toBeNull();
    expect(planMuteResultNotice("all", undefined)).toBeNull();
    expect(
      planMuteResultNotice("none", { applied: false, reason: "unsupported_source" }),
    ).toBeNull();
    expect(
      planMuteResultNotice("mentions", {
        applied: false,
        reason: "unsupported_source",
      }),
    ).toBeNull();
  });

  it("maps each bridge reason to an honest localized hint", () => {
    expect(
      planMuteResultNotice("mentions", {
        applied: false,
        reason: "mentions_only_unsupported",
      }),
    ).toEqual({ key: "notifications.hint.mentionsOnlyLocal" });
    expect(
      planMuteResultNotice("none", {
        applied: false,
        reason: "duration_unsupported",
      }),
    ).toEqual({ key: "notifications.hint.durationUnsupported" });
    expect(
      planMuteResultNotice("none", {
        applied: false,
        reason: "unsupported_bot_api",
      }),
    ).toEqual({ key: "notifications.hint.unsupportedBotApi" });
    expect(
      planMuteResultNotice("none", {
        applied: false,
        reason: "unsupported_api",
      }),
    ).toEqual({ key: "notifications.hint.unsupportedApi" });
    expect(
      planMuteResultNotice("none", {
        applied: false,
        reason: "bridge_error",
      }),
    ).toEqual({ key: "notifications.hint.bridgeError" });
    expect(
      planMuteResultNotice("none", {
        applied: false,
        reason: "some_new_bridge_reason",
      }),
    ).toEqual({ key: "notifications.hint.generic" });
  });

  it("reports a platform mode that differs from the requested level", () => {
    expect(
      planMuteResultNotice("mentions", { applied: true, platform_mode: "mentions" }),
    ).toBeNull();
    expect(
      planMuteResultNotice("none", { applied: true, platform_mode: "none" }),
    ).toBeNull();
    expect(
      planMuteResultNotice("mentions", { applied: true, platform_mode: "none" }),
    ).toEqual({ key: "notifications.hint.platformDiffers", mode: "none" });
  });
});

describe("shouldNotifyInApp", () => {
  it("never notifies outgoing echoes", () => {
    expect(
      shouldNotifyInApp(chat({ notification_level: "all" }), message({ direction: "outgoing" })),
    ).toBe(false);
  });

  it("suppresses everything for none, legacy mute and an active network mute", () => {
    const now = Date.parse("2026-12-23T12:00:00.000Z");
    expect(
      shouldNotifyInApp(chat({ notification_level: "none" }), message(), ALICE, now),
    ).toBe(false);
    expect(shouldNotifyInApp(chat({ muted: true }), message(), ALICE, now)).toBe(false);
    expect(
      shouldNotifyInApp(
        chat({ notification_level: "all", muted_until: "2026-12-24T00:00:00.000Z" }),
        message(),
        ALICE,
        now,
      ),
    ).toBe(false);
    expect(
      shouldNotifyInApp(
        chat({ notification_level: "all", muted_until: "2026-12-22T00:00:00.000Z" }),
        message(),
        ALICE,
        now,
      ),
    ).toBe(true);
  });

  it("lets all messages through", () => {
    expect(
      shouldNotifyInApp(chat({ notification_level: "all" }), message(), ALICE),
    ).toBe(true);
    expect(shouldNotifyInApp(chat({}), message(), ALICE)).toBe(true);
  });

  it("lets every direct message through for mentions-only chats", () => {
    expect(
      shouldNotifyInApp(
        chat({ kind: "direct", notification_level: "mentions" }),
        message({ text: "hi" }),
        ALICE,
      ),
    ).toBe(true);
  });

  it("suppresses group messages without a self mention in mentions-only chats", () => {
    expect(
      shouldNotifyInApp(
        chat({ notification_level: "mentions" }),
        message({ text: "just chatting with @alice_2" }),
        ALICE,
      ),
    ).toBe(false);
    expect(
      shouldNotifyInApp(
        chat({ notification_level: "mentions" }),
        message({ text: "nothing here" }),
        ALICE,
      ),
    ).toBe(false);
  });

  it("notifies on username, @all, bridge mention of self and mention_all metadata", () => {
    const mentionsChat = chat({ notification_level: "mentions" });
    expect(
      shouldNotifyInApp(
        mentionsChat,
        message({ text: "hey @alice, check this" }),
        ALICE,
      ),
    ).toBe(true);
    expect(
      shouldNotifyInApp(
        mentionsChat,
        message({ text: "@all stands alone too" }),
        ALICE,
      ),
    ).toBe(true);
    expect(
      shouldNotifyInApp(
        mentionsChat,
        message({ text: "@all" }),
        ALICE,
      ),
    ).toBe(true);
    expect(
      shouldNotifyInApp(
        mentionsChat,
        message({
          text: "hey",
          mentions: [{ token: "+420777123456", name: "Alice" }],
        }),
        ALICE,
      ),
    ).toBe(true);
    expect(
      shouldNotifyInApp(
        mentionsChat,
        message({
          text: "hey",
          mentions: [{ token: "alice", name: "Alice" }],
        }),
        ALICE,
      ),
    ).toBe(true);
    expect(
      shouldNotifyInApp(
        mentionsChat,
        message({
          text: "hey",
          raw_metadata: { mention_all: true },
        }),
        ALICE,
      ),
    ).toBe(true);
  });

  it("checks poll text for mentions in mentions-only chats", () => {
    const mentionsChat = chat({ notification_level: "mentions" });
    expect(
      shouldNotifyInApp(
        mentionsChat,
        message({ text: null, poll: poll({ question: "Lunch with @alice?" }) }),
        ALICE,
      ),
    ).toBe(true);
    expect(
      shouldNotifyInApp(
        mentionsChat,
        message({ text: null, poll: poll({ question: "Lunch?" }) }),
        ALICE,
      ),
    ).toBe(false);
  });

  it("mirrors mention-all bridge refs and email/url @ boundaries", () => {
    const mentionsChat = chat({ notification_level: "mentions" });
    expect(
      shouldNotifyInApp(
        mentionsChat,
        message({ text: "ping", mentions: [{ token: "everyone", name: "All" }] }),
        ALICE,
      ),
    ).toBe(true);
    expect(
      shouldNotifyInApp(
        mentionsChat,
        message({ text: "mail me at bob@alice.com" }),
        ALICE,
      ),
    ).toBe(false);
  });

  it("matches every provider group mention case-insensitively like the server", () => {
    const mentionsChat = chat({ notification_level: "mentions" });
    for (const text of [
      "@ALL",
      "@Everyone",
      "@HERE",
      "@channel",
      "hey @all!",
      "(@Channel), ping",
      "@here\n",
    ]) {
      expect(
        shouldNotifyInApp(mentionsChat, message({ text }), ALICE),
        text,
      ).toBe(true);
    }
    for (const text of [
      "@allx",
      "@all_2",
      "foo@all",
      "a@all.com",
      "@all.com",
      "@all-something",
      "@everyone2",
      "@here+1",
      "@channel.org",
    ]) {
      expect(
        shouldNotifyInApp(mentionsChat, message({ text }), ALICE),
        text,
      ).toBe(false);
    }
  });

  it("uses the server's self-mention boundary rules for punctuation", () => {
    const mentionsChat = chat({ notification_level: "mentions" });
    for (const text of [
      "@alice",
      "hey @alice, check this",
      "hey @alice.",
      "(@alice)",
      "@alice!",
      "@alice\n",
      "@alice. Ok",
    ]) {
      expect(
        shouldNotifyInApp(mentionsChat, message({ text }), ALICE),
        text,
      ).toBe(true);
    }
    for (const text of [
      "@alice-bot",
      "@alice+1",
      "@alice.com",
      "@alice-b",
      "@alice.b",
      "@alice._",
      "@alice.-",
      "x@alice",
      "https://x/@alice",
      "@alice2",
      "alice",
    ]) {
      expect(
        shouldNotifyInApp(mentionsChat, message({ text }), ALICE),
        text,
      ).toBe(false);
    }
  });

  it("suppresses foreground notices for snoozed chats like the server", () => {
    const now = Date.parse("2026-12-23T12:00:00.000Z");
    const future = "2026-12-24T00:00:00.000Z";
    const past = "2026-12-22T00:00:00.000Z";
    for (const kind of ["group", "direct"] as const) {
      for (const level of NOTIFICATION_LEVELS) {
        expect(
          shouldNotifyInApp(
            chat({ kind, notification_level: level, snoozed_until: future }),
            message({ text: "@alice" }),
            ALICE,
            now,
          ),
        ).toBe(false);
        expect(
          shouldNotifyInApp(
            chat({ kind, notification_level: level, snoozed_until: past }),
            message({ text: "@alice" }),
            ALICE,
            now,
          ),
        ).toBe(level === "none" ? false : true);
      }
    }
    expect(
      shouldNotifyInApp(
        chat({ notification_level: "mentions", snoozed_until: null }),
        message({ text: "@alice" }),
        ALICE,
        now,
      ),
    ).toBe(true);
    expect(
      shouldNotifyInApp(
        chat({ notification_level: "all", snoozed_until: "not-a-date" }),
        message({ text: "hi" }),
        ALICE,
        now,
      ),
    ).toBe(true);
  });

  it("matches localized mention refs, mention_all flags and poll option text", () => {
    const mentionsChat = chat({ notification_level: "mentions" });
    expect(
      shouldNotifyInApp(
        mentionsChat,
        message({
          text: "hi",
          mentions: [{ token: "125413296730353", name: "Alice A" }],
        }),
        ALICE,
      ),
    ).toBe(true);
    expect(
      shouldNotifyInApp(
        mentionsChat,
        message({
          text: "hi",
          mentions: [{ token: "@EVERYONE", name: "" }],
        }),
        ALICE,
      ),
    ).toBe(true);
    expect(
      shouldNotifyInApp(
        mentionsChat,
        message({
          text: null,
          poll: poll({
            question: "Lunch?",
            options: [
              { id: "a", text: "Pizza" },
              { id: "b", text: "Ask @alice" },
            ],
          }),
        }),
        ALICE,
      ),
    ).toBe(true);
    expect(
      shouldNotifyInApp(
        mentionsChat,
        message({ text: null, poll: poll({ question: "Ping @ALL" }) }),
        ALICE,
      ),
    ).toBe(true);
  });

  it("builds legacy-compatible notification PATCH bodies", () => {
    expect(chatNotificationPatch("all")).toEqual({
      notification_level: "all",
      muted: false,
    });
    expect(chatNotificationPatch("mentions")).toEqual({
      notification_level: "mentions",
      muted: false,
    });
    expect(chatNotificationPatch("none")).toEqual({
      notification_level: "none",
      muted: true,
    });
  });
});
