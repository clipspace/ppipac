import { describe, expect, it } from "vitest";

import {
  inlineReplyClientId,
  NOTIFICATION_ACTIONS,
  NOTIFICATION_PREVIEW_MAX_CHARS,
  notificationPreviewForMessage,
  notificationResponseKey,
  planNotificationResponse,
  planReplySendOutcome,
  rememberHandledResponse,
  sentMessageNotificationPreview,
  type NotificationResponseInput,
  type NotificationStep,
} from "./notification-actions";

const DEFAULT_ACTION = "expo.modules.notifications.actions.DEFAULT";

/** A banner tap in an unlocked app, with nothing else going on. */
const base: NotificationResponseInput = {
  action: DEFAULT_ACTION,
  isDefaultAction: true,
  chatId: "chat-1",
  text: "",
  route: null,
  unlocked: true,
  activeChatId: null,
};

const reply = (overrides: Partial<NotificationResponseInput> = {}) =>
  planNotificationResponse({
    ...base,
    action: NOTIFICATION_ACTIONS.reply,
    isDefaultAction: false,
    text: "hello",
    ...overrides,
  });

const button = (action: string, overrides: Partial<NotificationResponseInput> = {}) =>
  planNotificationResponse({
    ...base,
    action,
    isDefaultAction: false,
    ...overrides,
  });

const types = (steps: NotificationStep[]) => steps.map((step) => step.type);

describe("a banner that arrived while the vault was locked", () => {
  const lockedChat = { remoteId: "ppipac:dm:a:b", accountId: null };
  const tap = { ...base, chatId: null, lockedChat };

  it("opens the right chat once unlocked, or waits for the unlock", () => {
    expect(planNotificationResponse(tap)).toEqual([
      { type: "dismiss" },
      { type: "resolve-chat", ...lockedChat },
    ]);
    expect(planNotificationResponse({ ...tap, unlocked: false })).toEqual([
      { type: "dismiss" },
      { type: "queue-resolve-chat", ...lockedChat },
    ]);
  });

  it("prefers a known chat id and ignores other actions", () => {
    expect(types(planNotificationResponse({ ...tap, chatId: "chat-1" }))).toEqual([
      "dismiss",
      "open-chat",
    ]);
    expect(
      types(planNotificationResponse({ ...tap, isDefaultAction: false })),
    ).toEqual(["dismiss"]);
  });
});

describe("notification response plan", () => {
  it("always dismisses first, whatever the action", () => {
    // The system's reply spinner only ends when the app cancels or updates the
    // banner, so no path - not even an empty reply or a stale action - may skip
    // the dismissal.
    const actions = [
      DEFAULT_ACTION,
      NOTIFICATION_ACTIONS.reply,
      NOTIFICATION_ACTIONS.markRead,
      NOTIFICATION_ACTIONS.mute,
      NOTIFICATION_ACTIONS.markAllRead,
      "something-unknown",
    ];
    for (const action of actions) {
      for (const unlocked of [false, true]) {
        for (const chatId of [null, "chat-1"]) {
          for (const text of ["", "hello"]) {
            for (const route of [null, "updates"]) {
              const steps = planNotificationResponse({
                action,
                isDefaultAction: action === DEFAULT_ACTION,
                chatId,
                text,
                route,
                unlocked,
                activeChatId: null,
              });
              expect(steps[0]).toEqual({ type: "dismiss" });
            }
          }
        }
      }
    }
  });

  it("opens the chat on a tap, or waits for the unlock screen", () => {
    expect(types(planNotificationResponse(base))).toEqual([
      "dismiss",
      "open-chat",
    ]);
    expect(
      types(planNotificationResponse({ ...base, unlocked: false })),
    ).toEqual(["dismiss", "queue-open-chat"]);
  });

  it("only dismisses a tap for the chat already visible on screen", () => {
    expect(
      planNotificationResponse({ ...base, activeChatId: "chat-1" }),
    ).toEqual([{ type: "dismiss" }]);
    // A locked screen shows no chat, so the same tap still queues the open.
    expect(
      types(
        planNotificationResponse({
          ...base,
          unlocked: false,
          activeChatId: "chat-1",
        }),
      ),
    ).toEqual(["dismiss", "queue-open-chat"]);
  });

  it("still opens a different chat while another is on screen", () => {
    expect(
      types(planNotificationResponse({ ...base, activeChatId: "chat-2" })),
    ).toEqual(["dismiss", "open-chat"]);
    expect(
      types(
        planNotificationResponse({
          ...base,
          unlocked: false,
          activeChatId: "chat-2",
        }),
      ),
    ).toEqual(["dismiss", "queue-open-chat"]);
  });

  it("sends a reply with an unlocked vault, even when the chat is not open", () => {
    // The DEK is in memory, so no navigation is needed to reach the API.
    expect(types(reply({ activeChatId: null }))).toEqual(["dismiss", "send"]);
    expect(types(reply({ activeChatId: "chat-2" }))).toEqual([
      "dismiss",
      "send",
    ]);
  });

  it("sends a reply when the chat is already open", () => {
    expect(types(reply({ activeChatId: "chat-1" }))).toEqual([
      "dismiss",
      "send",
    ]);
  });

  it("never sends while locked: it drafts and queues the chat", () => {
    const steps = reply({ unlocked: false, activeChatId: "chat-1" });
    expect(types(steps)).toEqual(["dismiss", "draft", "queue-open-chat"]);
    expect(steps).toContainEqual({ type: "draft", chatId: "chat-1", text: "hello" });
  });

  it("trims the reply text before deciding", () => {
    expect(types(reply({ text: "  hi  ", activeChatId: "chat-1" }))).toEqual([
      "dismiss",
      "send",
    ]);
    expect(planNotificationResponse({ ...base, action: NOTIFICATION_ACTIONS.reply, isDefaultAction: false, text: "   " })).toEqual([
      { type: "dismiss" },
    ]);
  });

  it("marks read immediately when unlocked, otherwise queues it", () => {
    expect(types(button(NOTIFICATION_ACTIONS.markRead))).toEqual([
      "dismiss",
      "mark-read",
    ]);
    expect(
      types(button(NOTIFICATION_ACTIONS.markRead, { unlocked: false })),
    ).toEqual(["dismiss", "queue-chat-action"]);
  });

  it("mutes immediately when unlocked, otherwise queues it", () => {
    expect(types(button(NOTIFICATION_ACTIONS.mute))).toEqual([
      "dismiss",
      "mute",
    ]);
    expect(types(button(NOTIFICATION_ACTIONS.mute, { unlocked: false }))).toEqual(
      ["dismiss", "queue-chat-action"],
    );
  });

  it("handles the summary's mark-all-read with or without the vault", () => {
    expect(types(button(NOTIFICATION_ACTIONS.markAllRead, { chatId: null }))).toEqual([
      "dismiss",
      "mark-all-read",
    ]);
    expect(
      types(button(NOTIFICATION_ACTIONS.markAllRead, { chatId: null, unlocked: false })),
    ).toEqual(["dismiss", "queue-mark-all-read"]);
  });

  it("opens Settings for the update notice, and defers it while locked", () => {
    const updates = { ...base, route: "updates" };
    expect(types(planNotificationResponse(updates))).toEqual([
      "dismiss",
      "open-updates",
    ]);
    expect(
      types(planNotificationResponse({ ...updates, unlocked: false })),
    ).toEqual(["dismiss", "queue-route"]);
  });

  it("only dismisses when there is no chat or the action is unknown", () => {
    expect(planNotificationResponse({ ...base, chatId: null })).toEqual([
      { type: "dismiss" },
    ]);
    expect(button("something-unknown")).toEqual([{ type: "dismiss" }]);
  });

  it("keeps the queued action id so it can run after unlock", () => {
    expect(
      button(NOTIFICATION_ACTIONS.mute, { unlocked: false }),
    ).toContainEqual({
      type: "queue-chat-action",
      chatId: "chat-1",
      action: NOTIFICATION_ACTIONS.mute,
    });
  });
});

describe("notification response keys", () => {
  it("builds the same key for the live listener and the headless task", () => {
    expect(
      notificationResponseKey({
        identifier: "chat-1",
        date: 1765000000000,
        action: NOTIFICATION_ACTIONS.reply,
        userText: "hello",
      }),
    ).toBe("chat-1:1765000000000:ppipac-reply:hello");
    expect(
      notificationResponseKey({
        identifier: "chat-1",
        date: "1765000000000",
        action: NOTIFICATION_ACTIONS.reply,
        userText: "hello",
      }),
    ).toBe("chat-1:1765000000000:ppipac-reply:hello");
  });

  it("separates replies that differ only in text or action", () => {
    const base = {
      identifier: "chat-1",
      date: 1,
      action: NOTIFICATION_ACTIONS.reply,
      userText: "a",
    };
    expect(notificationResponseKey(base)).not.toBe(
      notificationResponseKey({ ...base, userText: "b" }),
    );
    expect(notificationResponseKey(base)).not.toBe(
      notificationResponseKey({ ...base, action: NOTIFICATION_ACTIONS.markRead }),
    );
  });

  it("includes the per-reply token so a new identical reply is not a replay", () => {
    const base = {
      identifier: "chat-1",
      date: 1,
      action: NOTIFICATION_ACTIONS.reply,
      userText: "same",
    };
    const first = { ...base, replyToken: "reply-token-1" };
    const second = { ...base, replyToken: "reply-token-2" };
    expect(notificationResponseKey(first)).not.toBe(
      notificationResponseKey(second),
    );
    // A replay of the same action carries the same token and dedupes.
    expect(notificationResponseKey(first)).toBe(
      notificationResponseKey({ ...first }),
    );
    // Blank/absent tokens keep the legacy key shape.
    expect(notificationResponseKey({ ...base, replyToken: "" })).toBe(
      notificationResponseKey(base),
    );
  });
});

describe("handled response keys", () => {
  it("keeps a re-seen key instead of evicting it by its first arrival", () => {
    const handled = new Map<string, true>();
    rememberHandledResponse(handled, "a", 3);
    rememberHandledResponse(handled, "b", 3);
    // The same response arrives again: it moves to the end, not stays oldest.
    rememberHandledResponse(handled, "a", 3);
    rememberHandledResponse(handled, "c", 3);
    expect([...handled.keys()]).toEqual(["b", "a", "c"]);
    rememberHandledResponse(handled, "d", 3);
    // "b" is the oldest now - the still-arriving "a" survived.
    expect([...handled.keys()]).toEqual(["a", "c", "d"]);
  });

  it("stays idempotent for the same key and never exceeds the bound", () => {
    const handled = new Map<string, true>();
    rememberHandledResponse(handled, "a");
    rememberHandledResponse(handled, "a");
    expect([...handled.keys()]).toEqual(["a"]);
    for (let index = 0; index < 100; index++) {
      rememberHandledResponse(handled, `k${index}`);
    }
    expect(handled.size).toBe(50);
    expect(handled.has("k99")).toBe(true);
    expect(handled.has("a")).toBe(false);
  });
});

describe("inline reply idempotency", () => {
  const input = {
    notificationId: "chat-1",
    notificationDate: 1765000000000,
    messageId: "message-1",
    action: NOTIFICATION_ACTIONS.reply,
    chatId: "chat-1",
    text: "hello",
  };

  it("derives a stable client_id from the response identity", () => {
    const first = inlineReplyClientId(input);
    const replay = inlineReplyClientId({ ...input });
    expect(replay).toBe(first);
    expect(first.startsWith("reply-")).toBe(true);
    expect(first.length).toBeLessThanOrEqual(200);
  });

  it("changes the key when the reply or its source notification changes", () => {
    const base = inlineReplyClientId(input);
    expect(inlineReplyClientId({ ...input, text: "hello again" })).not.toBe(base);
    expect(inlineReplyClientId({ ...input, messageId: "message-2" })).not.toBe(base);
    expect(inlineReplyClientId({ ...input, notificationDate: 1765000000001 })).not.toBe(base);
    expect(inlineReplyClientId({ ...input, notificationId: "chat-2", chatId: "chat-2" })).not.toBe(base);
  });

  it("mixes in the per-reply nonce while keeping replays identical", () => {
    const withToken = { ...input, replyToken: "reply-token-1" };
    const first = inlineReplyClientId(withToken);
    expect(inlineReplyClientId({ ...withToken })).toBe(first);
    expect(first).not.toBe(inlineReplyClientId(input));
    expect(inlineReplyClientId({ ...withToken, replyToken: "reply-token-2" })).not.toBe(first);
    // Blank tokens preserve the legacy deterministic id.
    expect(inlineReplyClientId({ ...input, replyToken: "  " })).toBe(
      inlineReplyClientId(input),
    );
  });

  it("puts the derived key into the send step and keeps it across replays", () => {
    const steps = planNotificationResponse({
      ...base,
      action: NOTIFICATION_ACTIONS.reply,
      isDefaultAction: false,
      text: "hello",
      notificationId: input.notificationId,
      notificationDate: input.notificationDate,
      messageId: input.messageId,
    });
    const send = steps.find((step) => step.type === "send");
    expect(send).toEqual({
      type: "send",
      chatId: "chat-1",
      text: "hello",
      clientId: inlineReplyClientId(input),
    });
    const replay = planNotificationResponse({
      ...base,
      action: NOTIFICATION_ACTIONS.reply,
      isDefaultAction: false,
      text: "hello",
      notificationId: input.notificationId,
      notificationDate: input.notificationDate,
      messageId: input.messageId,
    });
    expect(replay.find((step) => step.type === "send")).toEqual(send);
  });

  it("uses the per-reply token in the planned send client_id", () => {
    const inputWithToken = { ...input, replyToken: "reply-token-1" };
    const send = reply(
      // `reply` helper uses base chat-1 and the overrides below.
      {
        action: NOTIFICATION_ACTIONS.reply,
        isDefaultAction: false,
        text: "hello",
        notificationId: input.notificationId,
        notificationDate: input.notificationDate,
        messageId: input.messageId,
        replyToken: "reply-token-1",
      },
    ).find((step) => step.type === "send");
    expect(send).toEqual({
      type: "send",
      chatId: "chat-1",
      text: "hello",
      clientId: inlineReplyClientId(inputWithToken),
    });
    const nextSend = reply({
      action: NOTIFICATION_ACTIONS.reply,
      isDefaultAction: false,
      text: "hello",
      notificationId: input.notificationId,
      notificationDate: input.notificationDate,
      messageId: input.messageId,
      replyToken: "reply-token-2",
    }).find((step) => step.type === "send");
    expect(nextSend).not.toEqual(send);
  });
});

describe("own-message notification previews", () => {
  it("uses trimmed, single-line, capped text", () => {
    expect(
      sentMessageNotificationPreview({ text: "  hello\n  world  ", kind: "text" }),
    ).toBe("hello world");
    const long = "x".repeat(NOTIFICATION_PREVIEW_MAX_CHARS + 50);
    const preview = sentMessageNotificationPreview({ text: long });
    expect(preview.length).toBeLessThanOrEqual(NOTIFICATION_PREVIEW_MAX_CHARS);
    expect(preview.endsWith("…")).toBe(true);
    expect(sentMessageNotificationPreview({ text: "hi\u0000there" })).toBe(
      "hi there",
    );
  });

  it("uses localized kind labels when there is no text", () => {
    expect(sentMessageNotificationPreview({ mediaKind: "image" })).toBe("Photo");
    expect(sentMessageNotificationPreview({ mediaKind: "video" })).toBe("Video");
    expect(
      sentMessageNotificationPreview({ mediaKind: "audio", voiceNote: true }),
    ).toBe("Voice note");
    expect(sentMessageNotificationPreview({ kind: "document" })).toBe(
      "Document",
    );
    expect(sentMessageNotificationPreview({ kind: "sticker" })).toBe("Sticker");
    // Text wins over the media label (caption).
    expect(
      sentMessageNotificationPreview({
        text: "look at this",
        mediaKind: "image",
      }),
    ).toBe("look at this");
  });

  it("never leaks view-once captions and handles polls/deleted rows", () => {
    expect(
      sentMessageNotificationPreview({
        text: "secret",
        mediaKind: "image",
        viewOnce: true,
      }),
    ).toBe("View-once photo");
    expect(
      sentMessageNotificationPreview({
        text: "secret",
        viewOnce: true,
      }),
    ).toBe("View-once media");
    expect(
      sentMessageNotificationPreview({
        kind: "poll",
        pollQuestion: "Lunch?",
      }),
    ).toBe("Poll: Lunch?");
    expect(
      sentMessageNotificationPreview({ kind: "poll" }),
    ).toBe("Poll");
    expect(sentMessageNotificationPreview({ deleted: true, text: "x" })).toBe(
      "Message deleted",
    );
    expect(sentMessageNotificationPreview({})).toBe("Message");
  });

  it("builds previews from saved message rows", () => {
    expect(
      notificationPreviewForMessage({
        text: null,
        kind: "image",
        media: { kind: "image" },
      }),
    ).toBe("Photo");
    expect(
      notificationPreviewForMessage({
        text: null,
        kind: "voice",
        media: { kind: "audio", voice_note: true },
      }),
    ).toBe("Voice note");
    expect(notificationPreviewForMessage(null)).toBe("Message");
  });
});

describe("inline reply send outcome", () => {
  it("reports a sent reply and leaves no draft", () => {
    expect(planReplySendOutcome("chat-1", "hello", true)).toEqual({
      draft: null,
      notice: "Sent",
    });
  });

  it("keeps the text as a draft and says so when the API fails", () => {
    expect(planReplySendOutcome("chat-1", "hello", false)).toEqual({
      draft: { chatId: "chat-1", text: "hello" },
      notice: "Reply not sent - saved as draft",
    });
  });
});
