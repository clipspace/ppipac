import { describe, expect, it } from "vitest";

import {
  NOTIFICATION_ACTIONS,
  planNotificationResponse,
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

  it("sends a reply directly only in the open chat with an unlocked vault", () => {
    expect(types(reply({ activeChatId: "chat-1" }))).toEqual([
      "dismiss",
      "send",
    ]);
  });

  it("saves a draft and opens the chat when another screen is showing", () => {
    expect(types(reply({ activeChatId: "chat-2" }))).toEqual([
      "dismiss",
      "draft",
      "open-chat",
    ]);
    expect(types(reply({ activeChatId: null }))).toEqual([
      "dismiss",
      "draft",
      "open-chat",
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
