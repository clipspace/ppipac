//Co-created by ai DeepSeek V4.1 Flash 1214
import { describe, expect, it } from "vitest";
import type { Href } from "expo-router";

import {
  CHAT_SINGULAR,
  NOTIFICATION_CHAT_OPTIONS,
  chatHref,
  dismissToChat,
  openChat,
  openChatFromNewChat,
  openChatFromNotification,
  openNoticeChat,
  openTab,
  tabHref,
} from "./chat-nav";

function fakeRouter() {
  const calls: Array<{
    kind: "navigate" | "dismissTo";
    href: Href;
    options?: unknown;
  }> = [];
  return {
    calls,
    router: {
      navigate(
        href: Href,
        options?: { dangerouslySingular?: boolean; withAnchor?: boolean },
      ) {
        calls.push({ kind: "navigate", href, options });
      },
      dismissTo(
        href: Href,
        options?: { dangerouslySingular?: boolean; withAnchor?: boolean },
      ) {
        calls.push({ kind: "dismissTo", href, options });
      },
    },
  };
}

describe("chatHref", () => {
  it("builds the conversation href with only the id by default", () => {
    expect(chatHref("chat-1")).toEqual({
      pathname: "/(app)/chat/[id]",
      params: { id: "chat-1" },
    });
  });

  it("preserves the message and tabSwipe params", () => {
    expect(chatHref("chat-1", { message: "msg-9" })).toEqual({
      pathname: "/(app)/chat/[id]",
      params: { id: "chat-1", message: "msg-9" },
    });
    expect(chatHref("chat-1", { tabSwipe: "1" })).toEqual({
      pathname: "/(app)/chat/[id]",
      params: { id: "chat-1", tabSwipe: "1" },
    });
    expect(chatHref("chat-1", { message: "msg-9", tabSwipe: "1" })).toEqual({
      pathname: "/(app)/chat/[id]",
      params: { id: "chat-1", message: "msg-9", tabSwipe: "1" },
    });
  });

  it("drops empty params instead of sending blank query values", () => {
    expect(chatHref("chat-1", { message: "", tabSwipe: "" })).toEqual({
      pathname: "/(app)/chat/[id]",
      params: { id: "chat-1" },
    });
  });
});

describe("openChat", () => {
  it("navigates with the singular option so existing copies are reused and cleaned", () => {
    const { calls, router } = fakeRouter();
    openChat(router, "chat-1");

    expect(calls).toEqual([
      {
        kind: "navigate",
        href: {
          pathname: "/(app)/chat/[id]",
          params: { id: "chat-1" },
        },
        options: CHAT_SINGULAR,
      },
    ]);
    expect(CHAT_SINGULAR).toEqual({ dangerouslySingular: true });
  });

  it("forwards message jump and tabSwipe params", () => {
    const { calls, router } = fakeRouter();
    openChat(router, "chat-1", { message: "msg-2", tabSwipe: "1" });
    expect(calls[0]?.href).toEqual({
      pathname: "/(app)/chat/[id]",
      params: { id: "chat-1", message: "msg-2", tabSwipe: "1" },
    });
    expect(calls[0]?.options).toEqual({ dangerouslySingular: true });
  });
});

describe("openChatFromNotification", () => {
  it("collapses to the inbox before navigating with the anchor", () => {
    const { calls, router } = fakeRouter();
    openChatFromNotification(router, "chat-2");

    expect(calls).toEqual([
      { kind: "dismissTo", href: "/(app)", options: undefined },
      {
        kind: "navigate",
        href: {
          pathname: "/(app)/chat/[id]",
          params: { id: "chat-2" },
        },
        options: { dangerouslySingular: true, withAnchor: true },
      },
    ]);
    expect(NOTIFICATION_CHAT_OPTIONS).toEqual({
      dangerouslySingular: true,
      withAnchor: true,
    });
  });

  it("forwards message jump params", () => {
    const { calls, router } = fakeRouter();
    openChatFromNotification(router, "chat-2", { message: "msg-5" });
    expect(calls[1]).toEqual({
      kind: "navigate",
      href: {
        pathname: "/(app)/chat/[id]",
        params: { id: "chat-2", message: "msg-5" },
      },
      options: { dangerouslySingular: true, withAnchor: true },
    });
  });
});

describe("openChatFromNewChat", () => {
  it("replaces the New chat flow with the inbox-anchored chat stack", () => {
    const { calls, router } = fakeRouter();
    openChatFromNewChat(router, "chat-3");

    expect(calls).toEqual([
      { kind: "dismissTo", href: "/(app)", options: undefined },
      {
        kind: "navigate",
        href: {
          pathname: "/(app)/chat/[id]",
          params: { id: "chat-3" },
        },
        options: { dangerouslySingular: true, withAnchor: true },
      },
    ]);
  });

  it("forwards params to the opened chat", () => {
    const { calls, router } = fakeRouter();
    openChatFromNewChat(router, "chat-3", { message: "msg-1" });
    expect(calls[1]?.href).toEqual({
      pathname: "/(app)/chat/[id]",
      params: { id: "chat-3", message: "msg-1" },
    });
  });
});

describe("openNoticeChat", () => {
  it("dismisses the banner without navigating when the notice is for the active chat", () => {
    const { calls, router } = fakeRouter();
    openNoticeChat(router, "chat-1", "chat-1");
    expect(calls).toEqual([]);
  });

  it("uses the inbox-anchored open when the notice is for another chat", () => {
    const { calls, router } = fakeRouter();
    openNoticeChat(router, "chat-2", "chat-1");
    expect(calls).toEqual([
      { kind: "dismissTo", href: "/(app)", options: undefined },
      {
        kind: "navigate",
        href: {
          pathname: "/(app)/chat/[id]",
          params: { id: "chat-2" },
        },
        options: { dangerouslySingular: true, withAnchor: true },
      },
    ]);
  });

  it("opens the chat when nothing is active", () => {
    const { calls, router } = fakeRouter();
    openNoticeChat(router, "chat-2", null);
    expect(calls.map((call) => call.kind)).toEqual(["dismissTo", "navigate"]);
  });
});

describe("dismissToChat", () => {
  it("uses dismissTo so a chat already below is popped to instead of duplicated", () => {
    const { calls, router } = fakeRouter();
    dismissToChat(router, "chat-1", { message: "msg-3" });
    expect(calls).toEqual([
      {
        kind: "dismissTo",
        href: {
          pathname: "/(app)/chat/[id]",
          params: { id: "chat-1", message: "msg-3" },
        },
        options: undefined,
      },
    ]);
  });
});

describe("tab navigation", () => {
  it("builds plain and tabSwipe hrefs", () => {
    expect(tabHref("/(app)")).toBe("/(app)");
    expect(tabHref("/(app)/settings", true)).toEqual({
      pathname: "/(app)/settings",
      params: { tabSwipe: "1" },
    });
  });

  it("pops to Messages but pushes the other primary destinations", () => {
    // Messages is the stack root: dismissTo pops a conversation back to it.
    // Settings/Account must not replace the inbox, or Android back exits.
    const { calls, router } = fakeRouter();
    openTab(router, "/(app)");
    openTab(router, "/(app)/settings", { tabSwipe: true });
    openTab(router, "/(app)/accounts");
    expect(calls).toEqual([
      { kind: "dismissTo", href: "/(app)", options: undefined },
      {
        kind: "navigate",
        href: { pathname: "/(app)/settings", params: { tabSwipe: "1" } },
        options: undefined,
      },
      { kind: "navigate", href: "/(app)/accounts", options: undefined },
    ]);
  });
});
