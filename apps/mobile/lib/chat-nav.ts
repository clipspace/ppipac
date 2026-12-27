//Co-created by ai DeepSeek V4.1 Flash 1214
import type { Href } from "expo-router";

/**
 * Navigation helpers for conversations and the primary dock tabs.
 *
 * A conversation is a single stack identity (`dangerouslySingular` on the
 * screen plus `dangerouslySingular: true` on navigation): opening a chat that
 * is already in the stack moves it to the top and drops older copies, instead
 * of pushing a duplicate the reader has to back out of repeatedly.
 *
 * Primary tabs split by intent. Messages is the stack root, so it pops back to
 * the inbox with `dismissTo`. Settings and Account are ordinary pushed screens:
 * `navigate` keeps whatever was below them, so Android back returns there
 * instead of leaving the app. (`dismissTo` on a route that is not in the stack
 * removes the current screen, which left Settings/Account alone on the stack.)
 */

export interface ChatNavParams {
  /** Jump to and highlight a specific message. */
  message?: string;
  /** Marks a destination switch already animated by TabSwipe. */
  tabSwipe?: string;
}

export type ChatHref = {
  pathname: "/(app)/chat/[id]";
  params: { id: string; message?: string; tabSwipe?: string };
};

export function chatHref(
  chatId: string,
  params: ChatNavParams = {},
): ChatHref {
  const next: ChatHref["params"] = { id: chatId };
  if (params.message) next.message = params.message;
  if (params.tabSwipe) next.tabSwipe = params.tabSwipe;
  return { pathname: "/(app)/chat/[id]", params: next };
}

export const CHAT_SINGULAR = { dangerouslySingular: true } as const;

export const NOTIFICATION_CHAT_OPTIONS = {
  dangerouslySingular: true,
  withAnchor: true,
} as const;

/** Structural router slice used by these helpers (keeps tests expo-free). */
export interface ChatNavRouter {
  navigate: (
    href: Href,
    options?: { dangerouslySingular?: boolean; withAnchor?: boolean },
  ) => void;
  dismissTo: (
    href: Href,
    options?: { dangerouslySingular?: boolean; withAnchor?: boolean },
  ) => void;
}

/** The stack root: the inbox every conversation is opened above. */
const ROOT_TAB: TabPath = "/(app)";

/** Collapse to the inbox and anchor the chat above it (`[inbox, chat]`). */
function openAnchoredChat(
  router: ChatNavRouter,
  chatId: string,
  params?: ChatNavParams,
): void {
  router.dismissTo(ROOT_TAB);
  router.navigate(chatHref(chatId, params), NOTIFICATION_CHAT_OPTIONS);
}

/** Open a conversation, reusing an existing screen for the same chat id. */
export function openChat(
  router: ChatNavRouter,
  chatId: string,
  params?: ChatNavParams,
): void {
  router.navigate(chatHref(chatId, params), CHAT_SINGULAR);
}

/**
 * Open a conversation from a notification tap.
 *
 * First collapse the stack to the inbox so nothing from the previous stack
 * (another chat, settings...) sits below the chat, then navigate with the
 * anchor so a cold start also seeds the inbox under the chat. Back from the
 * chat always lands on the inbox, never on an older chat and never exits.
 */
export function openChatFromNotification(
  router: ChatNavRouter,
  chatId: string,
  params?: ChatNavParams,
): void {
  openAnchoredChat(router, chatId, params);
}

/**
 * Open a conversation created or picked in a pushed flow (New chat, New SMS).
 *
 * Same stack shape as a notification open: drop the intermediate screens and
 * anchor the conversation on the inbox, so back from the chat returns to the
 * inbox instead of a stale New chat form.
 */
export function openChatFromNewChat(
  router: ChatNavRouter,
  chatId: string,
  params?: ChatNavParams,
): void {
  openAnchoredChat(router, chatId, params);
}

/**
 * Tapping a foreground notice: a notice for the conversation already on
 * screen has nowhere to go, so only the banner is dismissed. Rebuilding the
 * stack for the same chat would reset the reader's scroll/back history.
 * Notices for another chat still go through the inbox-anchored open.
 */
export function openNoticeChat(
  router: ChatNavRouter,
  chatId: string,
  activeChatId: string | null,
  params?: ChatNavParams,
): void {
  if (activeChatId === chatId) return;
  openChatFromNotification(router, chatId, params);
}

/** Pop back to a conversation already in the stack, or replace the current screen. */
export function dismissToChat(
  router: ChatNavRouter,
  chatId: string,
  params?: ChatNavParams,
): void {
  router.dismissTo(chatHref(chatId, params));
}

export type TabPath =
  | "/(app)"
  | "/(app)/settings"
  | "/(app)/accounts"
  | "/(app)/experimental/feed";

export interface TabHref {
  pathname: TabPath;
  params?: { tabSwipe: "1" };
}

export function tabHref(pathname: TabPath, tabSwipe = false): Href {
  return tabSwipe ? { pathname, params: { tabSwipe: "1" } } : pathname;
}

/**
 * Switch primary destination.
 *
 * Messages pops back to the inbox when a conversation (or another tab) is on
 * top. Settings and Account push instead of replacing, so the inbox stays below
 * them and Android back has somewhere to return.
 */
export function openTab(
  router: ChatNavRouter,
  pathname: TabPath,
  options: { tabSwipe?: boolean } = {},
): void {
  const href = tabHref(pathname, options.tabSwipe);
  if (pathname === ROOT_TAB) router.dismissTo(href);
  else router.navigate(href);
}
