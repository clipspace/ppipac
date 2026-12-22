import { describe, expect, it } from "vitest";

import {
  NOTIFICATION_ACTIONS,
  planNotificationResponse,
  planReplySendOutcome,
  rememberHandledResponse,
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
