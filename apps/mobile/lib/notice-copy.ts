import {
  buildContactDirectory,
  resolveChatTitle,
  validDisplayName,
  type ContactDirectory,
  type ContactNameLike,
  type ParticipantNameLike,
} from "./contact-names";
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
  chat: Pick<ChatRow["chat"], "kind" | "title"> &
    Partial<Pick<ChatRow["chat"], "id" | "remote_id" | "source">>;
  last_message: BetaMessage | null;
};

export interface NoticeContactOptions {
  /** API contacts for contact-name resolution of the title and sender. */
  contacts?: readonly ContactNameLike[];
  /** Group participants, when cached; fills LID/phone aliases too. */
  participants?: readonly ParticipantNameLike[];
  /** Prebuilt merged directory, preferred when the caller already has one. */
  directory?: ContactDirectory;
}

function directoryFromOptions(
  options: NoticeContactOptions,
): ContactDirectory {
  return (
    options.directory ??
    buildContactDirectory(options.contacts ?? [], options.participants ?? [])
  );
}

/** Resolved chat title for the heads-up (contact name beats a masked title). */
export function noticeChatTitle(
  notice: NoticeLike,
  row: NoticeChat | undefined,
  options: NoticeContactOptions = {},
): string {
  const directory = directoryFromOptions(options);
  const resolved = row ? resolveChatTitle(row.chat, directory) : null;
  return (
    resolved ??
    validDisplayName(notice.title) ??
    translateCurrent("chat.newMessage")
  );
}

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
  options: NoticeContactOptions = {},
): string {
  if (!row || row.chat.kind !== "group") return notice.body;
  const last = row.last_message;
  if (!last || last.direction !== "incoming") return notice.body;
  if (messageSnippet(last) !== notice.body) return notice.body;
  const directory = directoryFromOptions(options);
  const chatTitle =
    resolveChatTitle(row.chat, directory) ?? row.chat.title;
  const sender = senderLabel(last, {
    chatTitle,
    direct: false,
    names: directory.names,
    phones: directory.phones,
  });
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
