import { describe, expect, it } from "vitest";

import { NOTIFICATION_ACTIONS } from "./notification-actions";
import {
  lockedChatFromData,
  backgroundPlannerInput,
  parseBackgroundNotificationResponse,
} from "./notification-task-payload";

const responsePayload = {
  actionIdentifier: NOTIFICATION_ACTIONS.reply,
  userText: "hello",
  notification: {
    date: 1765000000000,
    request: {
      identifier: "chat-1",
      content: {
        title: "Ada",
        body: "hi",
        data: {
          chat_id: "chat-1",
          message_id: "message-1",
        },
      },
    },
  },
};

describe("background notification response payload", () => {
  it("parses a notification response from expo's TaskManager bundle", () => {
    expect(parseBackgroundNotificationResponse(responsePayload)).toEqual({
      action: NOTIFICATION_ACTIONS.reply,
      isDefaultAction: false,
      chatId: "chat-1",
      text: "hello",
      route: null,
      notificationId: "chat-1",
      notificationDate: 1765000000000,
      messageId: "message-1",
      title: "Ada",
      replyToken: null,
    });
  });

  it("forwards the native reply token from the notification payload", () => {
    const parsed = parseBackgroundNotificationResponse({
      ...responsePayload,
      notification: {
        ...responsePayload.notification,
        request: {
          ...responsePayload.notification.request,
          content: {
            ...responsePayload.notification.request.content,
            data: {
              ...responsePayload.notification.request.content.data,
              ppipac_reply_token: "reply-token-1",
            },
          },
        },
      },
    });
    expect(parsed?.replyToken).toBe("reply-token-1");
  });

  it("treats an empty reply token as missing", () => {
    const parsed = parseBackgroundNotificationResponse({
      ...responsePayload,
      notification: {
        ...responsePayload.notification,
        request: {
          ...responsePayload.notification.request,
          content: {
            ...responsePayload.notification.request.content,
            data: {
              ...responsePayload.notification.request.content.data,
              ppipac_reply_token: "",
            },
          },
        },
      },
    });
    expect(parsed?.replyToken).toBeNull();
  });

  it("keeps a missing title as null for the confirmation fallback", () => {
    const parsed = parseBackgroundNotificationResponse({
      actionIdentifier: NOTIFICATION_ACTIONS.reply,
      notification: {
        date: 1,
        request: {
          identifier: "chat-1",
          content: { data: { chat_id: "chat-1" } },
        },
      },
    });
    expect(parsed?.title).toBeNull();
  });

  it("ignores payloads that are not notification responses", () => {
    expect(parseBackgroundNotificationResponse(null)).toBeNull();
    expect(parseBackgroundNotificationResponse({ data: {} })).toBeNull();
    expect(
      parseBackgroundNotificationResponse({
        notification: { request: { identifier: "chat-1" } },
      }),
    ).toBeNull();
  });

  it("maps into the same planner input as the live listener", () => {
    const response = parseBackgroundNotificationResponse({
      ...responsePayload,
      actionIdentifier: "expo.modules.notifications.actions.DEFAULT",
    });
    expect(response).not.toBeNull();
    const input = backgroundPlannerInput(response!, true);
    expect(input).toMatchObject({
      action: "expo.modules.notifications.actions.DEFAULT",
      isDefaultAction: true,
      chatId: "chat-1",
      unlocked: true,
      activeChatId: null,
      notificationId: "chat-1",
      notificationDate: 1765000000000,
      messageId: "message-1",
    });
  });

  it("forwards the per-reply token into the planner input", () => {
    const response = parseBackgroundNotificationResponse({
      ...responsePayload,
      notification: {
        ...responsePayload.notification,
        request: {
          ...responsePayload.notification.request,
          content: {
            ...responsePayload.notification.request.content,
            data: {
              ...responsePayload.notification.request.content.data,
              ppipac_reply_token: "reply-token-7",
            },
          },
        },
      },
    });
    expect(response?.replyToken).toBe("reply-token-7");
    expect(backgroundPlannerInput(response!, true).replyToken).toBe(
      "reply-token-7",
    );
  });

  it("keeps an update notice route and its reward-free default tap", () => {
    const response = parseBackgroundNotificationResponse({
      actionIdentifier: "expo.modules.notifications.actions.DEFAULT",
      notification: {
        date: 1,
        request: {
          identifier: "notice",
          content: { data: { route: "updates" } },
        },
      },
    });
    expect(response?.route).toBe("updates");
    expect(response?.chatId).toBeNull();
  });
});

describe("locked-vault banner data", () => {
  it("reads the chat a tap should open after the unlock", () => {
    expect(
      lockedChatFromData({ chat_ref: "42@s.whatsapp.net", chat_ref_account: "acc" }),
    ).toEqual({ remoteId: "42@s.whatsapp.net", accountId: "acc" });
    expect(lockedChatFromData({ chat_ref: "ppipac:lobby" })).toEqual({
      remoteId: "ppipac:lobby",
      accountId: null,
    });
    expect(lockedChatFromData({ chat_id: "chat-1" })).toBeNull();
    expect(lockedChatFromData(null)).toBeNull();
  });
});
