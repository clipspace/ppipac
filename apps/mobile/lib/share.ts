/**
 * Pure share payload builders plus the thin native-share layer used by every
 * "Share" surface in the app.
 *
 * Builders are free of React Native so they can be unit tested in Node. The
 * runtime helpers wrap React Native's `Share` sheet (and the existing
 * download/share-file helpers for media), map a dismissed sheet to a status
 * instead of an error, and fall back from a failed media file share to a text
 * share so a viewer/action row never ends in a dead end.
 */

import { Platform, Share } from "react-native";

import type { FeedPost } from "./experimental-feed";
import { feedPermalink } from "./feed-actions";
import type { BetaMessage } from "./types";
import { downloadMedia, shareFile } from "./media";

export interface SharePayload {
  title?: string;
  /** Text body shared alongside the optional URL. Never empty when url is set. */
  message: string;
  /** Canonical URL; Android gets it appended to the message, iOS gets `url`. */
  url?: string;
}

export interface SystemShareContent {
  title?: string;
  message: string;
  url?: string;
}

export type ShareOutcome = "shared" | "dismissed";

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function cleanUrl(value: unknown): string | null {
  const url = cleanText(value);
  if (!url) return null;
  if (/^(?:https?:\/\/|ppipac:\/\/)\S+$/i.test(url)) return url;
  return null;
}

function vcardValue(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

/**
 * In-app link to a conversation (and optionally a specific message). The
 * mobile scheme is `ppipac://` (app.json); the chat route reads the `message`
 * query parameter through the same path notifications use.
 */
export function buildChatDeepLink(
  chatId: string,
  messageId?: string | null,
): string | null {
  const id = cleanText(chatId);
  if (!id) return null;
  const base = `ppipac://chat/${encodeURIComponent(id)}`;
  const message = cleanText(messageId);
  return message ? `${base}?message=${encodeURIComponent(message)}` : base;
}

export interface MessageShareInput {
  text?: string | null;
  /** Caption of a media message when stored separately from `text`. */
  caption?: string | null;
  /** Localized media kind, used when the media has no caption. */
  kindLabel?: string | null;
  /** Sender/chat context line, e.g. "From Ada in Team". */
  context?: string | null;
  title?: string | null;
  url?: string | null;
}

/** Share text for a chat message: sender/chat context, body and deep link. */
export function buildMessageSharePayload(
  input: MessageShareInput,
): SharePayload | null {
  const context = cleanText(input.context);
  const body =
    cleanText(input.caption) ||
    cleanText(input.text) ||
    cleanText(input.kindLabel);
  const url = cleanUrl(input.url);
  if (!body && !url) return null;
  const message = [context, body].filter(Boolean).join("\n");
  const title = cleanText(input.title) || context;
  return {
    ...(title ? { title } : {}),
    message,
    ...(url ? { url } : {}),
  };
}

export interface PollShareInput {
  question: string;
  options: readonly { text: string; count?: number | null }[];
  context?: string | null;
  title?: string | null;
  url?: string | null;
}

/** Share text for a poll: question and one bullet line per option. */
export function buildPollSharePayload(
  input: PollShareInput,
): SharePayload | null {
  const question = cleanText(input.question);
  if (!question) return null;
  const lines: string[] = [];
  const context = cleanText(input.context);
  if (context) lines.push(context);
  lines.push(question);
  for (const option of input.options) {
    const label = cleanText(option.text);
    if (!label) continue;
    const count =
      typeof option.count === "number" &&
      Number.isFinite(option.count) &&
      option.count >= 0
        ? Math.floor(option.count)
        : null;
    lines.push(`• ${label}${count === null ? "" : ` (${count})`}`);
  }
  const url = cleanUrl(input.url);
  const title = cleanText(input.title) || context;
  return {
    ...(title ? { title } : {}),
    message: lines.join("\n"),
    ...(url ? { url } : {}),
  };
}

export interface TranscriptShareOptions {
  /** Localized title line, e.g. "Voice message transcript". */
  header?: string | null;
  /** Sender/chat context line. */
  context?: string | null;
  title?: string | null;
  url?: string | null;
}

/** Share text for a voice-message transcript with a readable header. */
export function buildTranscriptSharePayload(
  transcript: string | null | undefined,
  options: TranscriptShareOptions = {},
): SharePayload | null {
  const body = cleanText(transcript);
  if (!body) return null;
  const header = cleanText(options.header);
  const context = cleanText(options.context);
  const head = [context, header].filter(Boolean).join(" · ");
  const title = cleanText(options.title) || header || context;
  const url = cleanUrl(options.url);
  return {
    ...(title ? { title } : {}),
    message: head ? `${head}\n\n${body}` : body,
    ...(url ? { url } : {}),
  };
}

export interface ContactShareInput {
  name?: string | null;
  phone?: string | null;
  handle?: string | null;
  note?: string | null;
  title?: string | null;
  url?: string | null;
}

/** Share a contact as a vCard 3.0 text card (plus optional profile URL). */
export function buildContactSharePayload(
  input: ContactShareInput,
): SharePayload | null {
  const name = cleanText(input.name);
  const phone = cleanText(input.phone);
  const handle = cleanText(input.handle);
  const note = cleanText(input.note);
  const url = cleanUrl(input.url);
  if (!name && !phone && !handle && !note) return null;
  const lines = ["BEGIN:VCARD", "VERSION:3.0"];
  if (name) lines.push(`FN:${vcardValue(name)}`);
  if (phone) lines.push(`TEL;TYPE=CELL:${vcardValue(phone)}`);
  if (handle) lines.push(`NICKNAME:${vcardValue(handle)}`);
  if (note) lines.push(`NOTE:${vcardValue(note)}`);
  if (url) lines.push(`URL:${vcardValue(url)}`);
  lines.push("END:VCARD");
  const title = cleanText(input.title) || name;
  return {
    ...(title ? { title } : {}),
    message: lines.join("\n"),
    ...(url ? { url } : {}),
  };
}

export interface ChatInfoShareInput {
  name?: string | null;
  details?: readonly (string | null | undefined)[];
  url?: string | null;
  title?: string | null;
}

/** Share a group/chat info card as readable text plus an optional deep link. */
export function buildChatInfoSharePayload(
  input: ChatInfoShareInput,
): SharePayload | null {
  const name = cleanText(input.name);
  const details = (input.details ?? []).map(cleanText).filter(Boolean);
  const url = cleanUrl(input.url);
  const lines = [name, ...details].filter(Boolean);
  if (lines.length === 0 && !url) return null;
  const title = cleanText(input.title) || name;
  return {
    ...(title ? { title } : {}),
    message: lines.join("\n"),
    ...(url ? { url } : {}),
  };
}

export interface LinkShareInput {
  url: string;
  title?: string | null;
  description?: string | null;
}

/** Share a link preview: title/description text plus the URL itself. */
export function buildLinkSharePayload(
  input: LinkShareInput,
): SharePayload | null {
  const url = cleanUrl(input.url);
  if (!url) return null;
  const title = cleanText(input.title);
  const description = cleanText(input.description);
  const message = [title, description].filter(Boolean).join("\n");
  return {
    ...(title ? { title } : {}),
    message,
    url,
  };
}

type FeedSharePost = Pick<
  FeedPost,
  | "platform"
  | "id"
  | "sourceRef"
  | "permalink"
  | "shortcode"
  | "isReel"
  | "media"
  | "caption"
  | "author"
>;

/** Share text for a feed reel/post: author, caption and public permalink. */
export function buildFeedSharePayload(
  post: FeedSharePost,
  options: { url?: string | null; title?: string | null } = {},
): SharePayload | null {
  const permalink = cleanUrl(options.url) ?? cleanUrl(feedPermalink(post));
  const first = post.media?.[0] ?? null;
  const mediaUrl =
    cleanUrl(first?.streamUrl) ??
    cleanUrl(first?.videoUrl) ??
    cleanUrl(first?.url);
  const url = permalink ?? mediaUrl;
  const username = cleanText(post.author?.username).replace(/^@+/, "");
  const author =
    (username ? `@${username}` : "") ||
    cleanText(post.author?.displayName) ||
    cleanText(options.title);
  const caption = cleanText(post.caption);
  const message = [author, caption].filter(Boolean).join("\n");
  if (!message && !url) return null;
  const title = cleanText(options.title) || author;
  return {
    ...(title ? { title } : {}),
    message,
    ...(url ? { url } : {}),
  };
}

/**
 * Turn a payload into the platform-specific `Share.share` content:
 * Android/web get the URL appended to the message (they ignore `url`), iOS
 * gets `url` as its own activity item. A URL already present in the text is
 * never duplicated.
 */
export function composeSystemShareContent(
  payload: SharePayload,
  platform: string = Platform.OS,
): SystemShareContent {
  const url = cleanUrl(payload.url);
  let message = cleanText(payload.message);
  const hasUrl = Boolean(url && message.includes(url));
  if (platform === "ios") {
    return {
      ...(payload.title ? { title: payload.title } : {}),
      message,
      ...(url ? { url } : {}),
    };
  }
  if (url && !hasUrl) message = message ? `${message}\n${url}` : url;
  return {
    ...(payload.title ? { title: payload.title } : {}),
    message,
  };
}

/** True when the native sheet resolved with RN's dismissed action. */
export function isShareDismissed(result: unknown): boolean {
  if (!result || typeof result !== "object") return false;
  const action = (result as { action?: unknown }).action;
  if (typeof action !== "string") return false;
  const dismissed =
    (Share as unknown as { dismissedAction?: string }).dismissedAction ??
    "dismissedAction";
  return action === dismissed || action === "dismissedAction";
}

/** Open the native share sheet for a text/link payload. Throws on failure. */
export async function shareText(payload: SharePayload): Promise<ShareOutcome> {
  const content = composeSystemShareContent(payload);
  const result = await Share.share(content);
  return isShareDismissed(result) ? "dismissed" : "shared";
}

export interface ShareMediaOptions {
  media: NonNullable<BetaMessage["media"]>;
  /** A cached/local URI; skips the download step when present. */
  localUri?: string | null;
  reveal?: boolean;
  dialogTitle: string;
  mimeType?: string | null;
  onProgress?: (fraction: number) => void;
  /** Text/link payload to share when the file download or share fails. */
  fallback?: SharePayload | null;
  /** Injectable helpers for tests. */
  download?: (
    media: NonNullable<BetaMessage["media"]>,
    options: { reveal?: boolean; onProgress?: (fraction: number) => void },
  ) => Promise<string>;
  shareFileFn?: (
    uri: string,
    options: { dialogTitle: string; mimeType?: string },
  ) => Promise<unknown>;
}

export interface ShareMediaResult {
  status: ShareOutcome;
  via: "file" | "text";
}

/**
 * Share a media file: reuse a cached URI or download it (forwarding progress),
 * hand it to expo-sharing via `shareFile`, and if anything fails fall back to
 * sharing the text/caption/deep-link payload instead of showing a dead end.
 */
export async function shareMediaWithFallback(
  options: ShareMediaOptions,
): Promise<ShareMediaResult> {
  const download = options.download ?? downloadMedia;
  const share = options.shareFileFn ?? shareFile;
  try {
    const local = cleanText(options.localUri);
    const uri =
      local ||
      (await download(options.media, {
        reveal: options.reveal,
        onProgress: options.onProgress,
      }));
    const mimeType = options.mimeType ?? options.media.mime_type ?? null;
    await share(uri, {
      dialogTitle: options.dialogTitle,
      ...(mimeType ? { mimeType } : {}),
    });
    return { status: "shared", via: "file" };
  } catch (cause) {
    if (!options.fallback) throw cause;
    try {
      const status = await shareText(options.fallback);
      return { status, via: "text" };
    } catch {
      throw cause;
    }
  }
}
