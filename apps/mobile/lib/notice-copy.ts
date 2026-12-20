import { messageSnippet } from "./format";
import { translateCurrent } from "./i18n/locales";
import { senderLabel } from "./sender-label";
import type { BetaMessage, ChatRow } from "./types";

/** The fields the heads-up needs from the realtime notice. */
export interface NoticeLike {
  chatId: string;
  title: string;
  body: string;
  at: number;
}

/** Only the cached chat fields the copy depends on, so tests stay small. */
type NoticeChat = {
  chat: Pick<ChatRow["chat"], "kind" | "title">;
  last_message: BetaMessage | null;
};

/**
 * The second line of the heads-up: the message, prefixed with who wrote it in
 * a group.
 *
 * The notice carries no sender, so the prefix comes from the newest cached
 * message of that chat. It is only used when that message is actually the one
 * the notice is about (same snippet): a reminder shares the chat but not the
 * message, and must not be attributed to whoever wrote last.
 */
export function noticeMessageLine(
  notice: NoticeLike,
  row: NoticeChat | undefined,
): string {
  if (!row || row.chat.kind !== "group") return notice.body;
  const last = row.last_message;
  if (!last || last.direction !== "incoming") return notice.body;
  if (messageSnippet(last) !== notice.body) return notice.body;
  const sender = senderLabel(last, { chatTitle: row.chat.title, direct: false });
  if (sender === "" || sender === translateCurrent("beta.unknownMember")) {
    return notice.body;
  }
  return `${sender}: ${notice.body}`;
}

/** What a screen reader says for the card: the chat, then the line it shows. */
export function noticeAccessibilityLabel(
  notice: NoticeLike,
  message: string,
): string {
  const title = notice.title.trim() || translateCurrent("chat.newMessage");
  return `${title}. ${message}`.trim();
}
