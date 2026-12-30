//Co-created by ai DeepSeek V4.1 Flash 1017

import { describe, expect, it } from "vitest";

import { PREFERENCE_DEFAULTS, type UserPreferences } from "@ppipac/contracts";

import {
  shouldPlayNotificationSound,
  soundIsDue,
  type NotificationSoundInput,
} from "./notification-sound";

function preferences(patch: Partial<UserPreferences> = {}): UserPreferences {
  return { ...PREFERENCE_DEFAULTS, ...patch };
}

function input(
  patch: {
    preferences?: Partial<UserPreferences>;
    message?: Partial<NotificationSoundInput["message"]>;
    chat?: { muted?: boolean; kind?: "direct" | "group" | "channel" | "unknown" } | null;
    username?: string | null;
    activeChatId?: string | null;
  } = {},
): NotificationSoundInput {
  return {
    preferences: preferences(patch.preferences),
    activeChatId: "activeChatId" in patch ? (patch.activeChatId ?? null) : "chat-open",
    message: {
      chat_id: "chat-other",
      direction: "incoming",
      text: "Are you there?",
      ...patch.message,
    },
    chat: "chat" in patch ? (patch.chat ?? null) : { muted: false },
    username: "username" in patch ? (patch.username ?? null) : "ann",
  };
}

describe("shouldPlayNotificationSound", () => {
  it("plays for an incoming message in another unmuted chat", () => {
    expect(shouldPlayNotificationSound(input())).toBe(true);
  });

  it("stays quiet for your own outgoing messages", () => {
    expect(
      shouldPlayNotificationSound(input({ message: { direction: "outgoing" } })),
    ).toBe(false);
  });

  it("stays quiet for the conversation already on screen", () => {
    expect(
      shouldPlayNotificationSound(
        input({ message: { chat_id: "chat-open" } }),
      ),
    ).toBe(false);
  });

  it("respects the chat mute switch", () => {
    expect(shouldPlayNotificationSound(input({ chat: { muted: true } }))).toBe(
      false,
    );
  });

  it("stays quiet when the chat row is unknown", () => {
    expect(shouldPlayNotificationSound(input({ chat: null }))).toBe(false);
  });

  it("respects the sound preference", () => {
    expect(
      shouldPlayNotificationSound(
        input({ preferences: { "notifications.sound": false } }),
      ),
    ).toBe(false);
  });

  it("follows notifications.mode: none", () => {
    expect(
      shouldPlayNotificationSound(
        input({ preferences: { "notifications.mode": "none" } }),
      ),
    ).toBe(false);
  });

  it("follows notifications.mode: mentions", () => {
    expect(
      shouldPlayNotificationSound(
        input({ preferences: { "notifications.mode": "mentions" } }),
      ),
    ).toBe(false);
    expect(
      shouldPlayNotificationSound(
        input({
          preferences: { "notifications.mode": "mentions" },
          message: { text: "ask @ann about it" },
        }),
      ),
    ).toBe(true);
  });

  it("follows chat notification levels and snooze", () => {
    const now = Date.parse("2026-12-23T12:00:00Z");
    const base = input();
    expect(
      shouldPlayNotificationSound({
        ...base,
        chat: { muted: false, notification_level: "none" },
        now,
      }),
    ).toBe(false);
    expect(
      shouldPlayNotificationSound({
        ...base,
        chat: { muted: false, notification_level: "mentions" },
        now,
      }),
    ).toBe(false);
    expect(
      shouldPlayNotificationSound({
        ...base,
        message: { ...base.message, chat_id: "chat-other", direction: "incoming", text: "hey @ann" },
        chat: { muted: false, notification_level: "mentions" },
        now,
      }),
    ).toBe(true);
    expect(
      shouldPlayNotificationSound({
        ...base,
        chat: { muted: false, snoozed_until: "2026-12-23T12:10:00Z" },
        now,
      }),
    ).toBe(false);
  });

  it("does not treat a longer name or an email as a mention", () => {
    for (const text of ["ask @anna", "ann@example.com", "@annette"]) {
      expect(
        shouldPlayNotificationSound(
          input({
            preferences: { "notifications.mode": "mentions" },
            message: { text },
          }),
        ),
        text,
      ).toBe(false);
    }
  });

  it("lets global mentions mode through direct chats, @all and mention refs", () => {
    expect(
      shouldPlayNotificationSound(
        input({
          preferences: { "notifications.mode": "mentions" },
          chat: { muted: false, kind: "direct" },
          message: { text: "hello" },
        }),
      ),
    ).toBe(true);
    expect(
      shouldPlayNotificationSound(
        input({
          preferences: { "notifications.mode": "mentions" },
          chat: { muted: false, kind: "group" },
          message: { text: "hey @all" },
        }),
      ),
    ).toBe(true);
    expect(
      shouldPlayNotificationSound(
        input({
          preferences: { "notifications.mode": "mentions" },
          chat: { muted: false, kind: "group" },
          message: { text: "hi @anna" },
        }),
      ),
    ).toBe(false);
  });

  it("stays quiet when mentions are requested without a username", () => {
    expect(
      shouldPlayNotificationSound(
        input({
          preferences: { "notifications.mode": "mentions" },
          message: { text: "ask @ann" },
          username: null,
        }),
      ),
    ).toBe(false);
  });

  it("merges a partial identity with the username fallback", () => {
    expect(
      shouldPlayNotificationSound({
        ...input({
          preferences: { "notifications.mode": "mentions" },
          message: { text: "ask @ann about it" },
        }),
        identity: { ids: ["420777123456@s.whatsapp.net"] },
      }),
    ).toBe(true);
    expect(
      shouldPlayNotificationSound({
        ...input({
          preferences: { "notifications.mode": "mentions" },
          message: { text: "ask @ann about it" },
        }),
        identity: { ids: ["420777123456@s.whatsapp.net"] },
        username: null,
      }),
    ).toBe(false);
  });
});

describe("soundIsDue", () => {
  it("allows the first blip whenever it comes", () => {
    expect(soundIsDue(0, 0)).toBe(true);
    expect(soundIsDue(0, 1199)).toBe(true);
  });

  it("allows one blip per interval after that", () => {
    expect(soundIsDue(5000, 6199)).toBe(false);
    expect(soundIsDue(5000, 6200)).toBe(true);
    expect(soundIsDue(5000, 9000)).toBe(true);
  });
});
