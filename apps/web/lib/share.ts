/**
 * Shared Web Share + clipboard fallback helpers for the web client.
 *
 * No React or network code lives here. The native share sheet is used when the
 * browser exposes a usable `navigator.share`; an aborted sheet is treated as a
 * quiet dismissal, while any other failure (including `NotAllowedError` and
 * unsupported file sharing) degrades to copying the text/link to the clipboard.
 * Media blobs are never fetched here: callers pass an already-loaded `File`
 * when they have one, and otherwise a permalink/text fallback is shared.
 */

export type ShareStatus = "shared" | "copied" | "aborted" | "failed";

export interface SharePayload {
  title?: string;
  text?: string;
  url?: string;
  /** Optional files the caller already loaded (e.g. media/avatar export). */
  files?: readonly File[];
}

interface NavigatorLike {
  share?: (data?: ShareDataLike) => Promise<void>;
  canShare?: (data?: ShareDataLike) => boolean;
  clipboard?: {
    writeText?: (text: string) => Promise<void>;
  };
}

interface ShareDataLike {
  title?: string;
  text?: string;
  url?: string;
  files?: File[];
}

interface DocumentLike {
  createElement: (tagName: string) => {
    value: string;
    style: Record<string, string>;
    setAttribute: (name: string, value: string) => void;
    select: () => void;
    remove: () => void;
  };
  body: {
    appendChild: (node: unknown) => void;
  };
  execCommand?: (command: string) => boolean;
}

export interface ShareEnvironment {
  /** Override for tests/SSR; defaults to the global navigator. */
  navigator?: NavigatorLike | null;
  /** Override for tests/SSR; defaults to the global document. */
  document?: DocumentLike | null;
}

function currentNavigator(env?: ShareEnvironment): NavigatorLike | null {
  if (env && Object.prototype.hasOwnProperty.call(env, "navigator")) {
    return env.navigator ?? null;
  }
  return typeof navigator !== "undefined" ? (navigator as unknown as NavigatorLike) : null;
}

function currentDocument(env?: ShareEnvironment): DocumentLike | null {
  if (env && Object.prototype.hasOwnProperty.call(env, "document")) {
    return env.document ?? null;
  }
  return typeof document !== "undefined"
    ? (document as unknown as DocumentLike)
    : null;
}

function isAbortError(cause: unknown): boolean {
  return Boolean(
    cause &&
      typeof cause === "object" &&
      (cause as { name?: unknown }).name === "AbortError",
  );
}

function normalizePayload(payload: SharePayload): {
  title: string;
  text: string;
  url: string;
  files: File[];
} {
  return {
    title: payload.title?.trim() ?? "",
    text: payload.text?.trim() ?? "",
    url: payload.url?.trim() ?? "",
    files: Array.isArray(payload.files)
      ? payload.files.filter((file): file is File => Boolean(file))
      : [],
  };
}

/** Human-readable clipboard fallback for any share payload. */
export function buildShareCopyText(payload: SharePayload): string {
  const { title, text, url, files } = normalizePayload(payload);
  if (text && url) return text.includes(url) ? text : `${text}\n${url}`;
  if (text) return text;
  if (url) return title ? `${title}\n${url}` : url;
  if (title) return title;
  if (files.length > 0) {
    return files
      .map((file) => file.name?.trim() ?? "")
      .filter(Boolean)
      .join(", ");
  }
  return "";
}

/**
 * Clipboard copy with the async Clipboard API and a legacy textarea fallback.
 * Returns false when the browser denies both paths.
 */
export async function copyShareText(
  text: string,
  env?: ShareEnvironment,
): Promise<boolean> {
  const value = text.trim();
  if (!value) return false;
  const nav = currentNavigator(env);
  try {
    if (nav?.clipboard?.writeText) {
      await nav.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fall through to the legacy textarea path.
  }
  const doc = currentDocument(env);
  if (!doc || typeof doc.createElement !== "function") return false;
  try {
    const area = doc.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    doc.body.appendChild(area);
    area.select();
    const ok =
      typeof doc.execCommand === "function" ? doc.execCommand("copy") : false;
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function buildShareData(
  payload: { title: string; text: string; url: string; files: File[] },
  includeFiles: boolean,
): ShareDataLike {
  const data: ShareDataLike = {};
  if (includeFiles && payload.files.length > 0) data.files = payload.files;
  if (payload.title) data.title = payload.title;
  if (payload.text) data.text = payload.text;
  if (payload.url) data.url = payload.url;
  return data;
}

/**
 * Share through `navigator.share` (optionally with files when
 * `navigator.canShare({ files })` agrees), otherwise copy the text/link to the
 * clipboard. `AbortError` is a quiet dismissal and never triggers a copy.
 */
export async function shareOrCopy(
  payload: SharePayload,
  env?: ShareEnvironment,
): Promise<ShareStatus> {
  const normalized = normalizePayload(payload);
  const copyText = buildShareCopyText(payload);
  if (
    !normalized.title &&
    !normalized.text &&
    !normalized.url &&
    normalized.files.length === 0
  ) {
    return "failed";
  }

  const nav = currentNavigator(env);
  const share = nav && typeof nav.share === "function" ? nav.share : null;
  if (share) {
    const files = normalized.files;
    if (files.length > 0) {
      let canShareFiles = true;
      if (nav && typeof nav.canShare === "function") {
        try {
          canShareFiles = nav.canShare({ files });
        } catch {
          canShareFiles = false;
        }
      }
      if (canShareFiles) {
        try {
          await share.call(nav, buildShareData(normalized, true));
          return "shared";
        } catch (cause) {
          if (isAbortError(cause)) return "aborted";
          // NotAllowedError / unsupported file share: try a text share or copy.
        }
      }
    }
    if (normalized.title || normalized.text || normalized.url) {
      try {
        await share.call(nav, buildShareData(normalized, false));
        return "shared";
      } catch (cause) {
        if (isAbortError(cause)) return "aborted";
        // NotAllowedError / unsupported: fall through to the clipboard.
      }
    }
  }

  return (await copyShareText(copyText, env)) ? "copied" : "failed";
}

/** Whether a share status needs user feedback, and which toast key to use. */
export function shareToastKey(
  status: ShareStatus,
): "share.copied" | "share.failed" | null {
  if (status === "copied") return "share.copied";
  if (status === "failed") return "share.failed";
  return null;
}

/* -------------------------------------------------------------------------- */
/* Permalinks and payload builders                                            */
/* -------------------------------------------------------------------------- */

/** Origin for share links; an explicit origin wins, SSR falls back to a path. */
export function shareOrigin(explicit?: string | null): string {
  const raw = explicit?.trim();
  if (raw) return raw.replace(/\/+$/, "");
  if (
    typeof window !== "undefined" &&
    window.location &&
    typeof window.location.origin === "string" &&
    window.location.origin
  ) {
    return window.location.origin.replace(/\/+$/, "");
  }
  return "";
}

export function chatPermalink(
  chatId: string,
  origin?: string | null,
): string {
  return `${shareOrigin(origin)}/app/chat/${encodeURIComponent(chatId)}`;
}

export function messagePermalink(
  chatId: string,
  messageId: string,
  origin?: string | null,
): string {
  return `${chatPermalink(chatId, origin)}?message=${encodeURIComponent(messageId)}`;
}

export interface PollShareShape {
  question: string;
  options: ReadonlyArray<{ text: string }>;
}

/** Plain-text poll summary: question followed by numbered options. */
export function summarizePoll(poll: PollShareShape): string {
  const lines: string[] = [];
  const question = poll.question?.trim() ?? "";
  if (question) lines.push(question);
  (poll.options ?? []).forEach((option, index) => {
    const text = option.text?.trim() ?? "";
    if (text) lines.push(`${index + 1}. ${text}`);
  });
  return lines.join("\n");
}

function withContext(body: string, senderLabel?: string | null, chatTitle?: string | null): string {
  const sender = senderLabel?.trim() ?? "";
  const chat = chatTitle?.trim() ?? "";
  const context = [sender, chat].filter(Boolean).join(" · ");
  if (body && context) return `${body}\n— ${context}`;
  return body || context;
}

export interface MessageShareInput {
  messageId: string;
  chatId: string;
  chatTitle?: string | null;
  senderLabel?: string | null;
  /** Rendered message body (caption preferred). */
  text?: string | null;
  kind?: string | null;
  mediaKind?: string | null;
  /** Localized media kind label (e.g. "Photo"), used for media-only rows. */
  mediaLabel?: string | null;
  poll?: PollShareShape | null;
  origin?: string | null;
}

export function buildMessageSharePayload(input: MessageShareInput): SharePayload {
  const chatTitle = input.chatTitle?.trim() ?? "";
  const sender = input.senderLabel?.trim() ?? "";
  let body = input.text?.trim() ?? "";
  if (!body && input.poll) body = summarizePoll(input.poll);
  if (!body && input.mediaKind) {
    const label = input.mediaLabel?.trim() || input.mediaKind;
    body = `[${label}]`;
  }
  if (!body && input.kind && input.kind !== "text") body = `[${input.kind}]`;
  const text = withContext(body, sender, chatTitle);
  return {
    title: chatTitle || sender || "ppipac",
    ...(text ? { text } : {}),
    url: messagePermalink(input.chatId, input.messageId, input.origin),
  };
}

export interface MediaShareInput {
  chatId?: string | null;
  messageId?: string | null;
  chatTitle?: string | null;
  senderLabel?: string | null;
  fileName?: string | null;
  mediaLabel?: string | null;
  /** Explicit page URL fallback when the media is not tied to a message. */
  pageUrl?: string | null;
  origin?: string | null;
}

export function buildMediaSharePayload(input: MediaShareInput): SharePayload {
  const label = input.mediaLabel?.trim() || "Media";
  const sender = input.senderLabel?.trim() ?? "";
  const chatTitle = input.chatTitle?.trim() ?? "";
  const fileName = input.fileName?.trim() ?? "";
  const context = [sender, chatTitle].filter(Boolean).join(" · ");
  let text = context ? `${label} from ${context}` : label;
  if (fileName) text = `${text}: ${fileName}`;
  const url =
    input.pageUrl?.trim() ||
    (input.chatId && input.messageId
      ? messagePermalink(input.chatId, input.messageId, input.origin)
      : input.chatId
        ? chatPermalink(input.chatId, input.origin)
        : "");
  return {
    title: fileName || chatTitle || label,
    text,
    ...(url ? { url } : {}),
  };
}

export interface PollShareInput {
  poll: PollShareShape;
  chatId: string;
  messageId: string;
  chatTitle?: string | null;
  senderLabel?: string | null;
  origin?: string | null;
}

export function buildPollSharePayload(input: PollShareInput): SharePayload {
  const summary = summarizePoll(input.poll);
  const text = withContext(summary, input.senderLabel, input.chatTitle);
  return {
    title: input.chatTitle?.trim() || input.poll.question?.trim() || "Poll",
    ...(text ? { text } : {}),
    url: messagePermalink(input.chatId, input.messageId, input.origin),
  };
}

export interface TranscriptShareInput {
  text: string;
  title?: string | null;
  chatTitle?: string | null;
  senderLabel?: string | null;
  chatId?: string | null;
  messageId?: string | null;
  origin?: string | null;
}

export function buildTranscriptSharePayload(
  input: TranscriptShareInput,
): SharePayload {
  const body = input.text?.trim() ?? "";
  const text = withContext(body, input.senderLabel, input.chatTitle);
  const title =
    input.chatTitle?.trim() || input.title?.trim() || "Transcript";
  const url =
    input.chatId && input.messageId
      ? messagePermalink(input.chatId, input.messageId, input.origin)
      : "";
  return {
    title,
    ...(text ? { text } : {}),
    ...(url ? { url } : {}),
  };
}

export interface ContactShareInput {
  name: string;
  phone?: string | null;
  username?: string | null;
  handle?: string | null;
  /** Optional profile/chat link when one actually exists. */
  url?: string | null;
  origin?: string | null;
}

/** vCard 3.0 text for a contact, useful when the target understands contacts. */
export function contactVCardText(input: ContactShareInput): string {
  const name = input.name?.trim() || input.username?.trim() || input.phone?.trim() || "Contact";
  const lines = ["BEGIN:VCARD", "VERSION:3.0", `FN:${name}`];
  const phone = input.phone?.trim();
  if (phone) lines.push(`TEL;TYPE=CELL:${phone}`);
  const username = input.username?.trim();
  if (username) lines.push(`NICKNAME:${username}`);
  const handle = input.handle?.trim();
  if (handle) lines.push(`X-PPIPAC-HANDLE:${handle}`);
  const url = input.url?.trim();
  if (url) lines.push(`URL:${url}`);
  lines.push("END:VCARD");
  return lines.join("\n");
}

export function buildContactSharePayload(
  input: ContactShareInput,
): SharePayload {
  const name = input.name?.trim() || input.username?.trim() || input.handle?.trim() || input.phone?.trim() || "Contact";
  const lines = [name];
  const phone = input.phone?.trim();
  if (phone) lines.push(`Phone: ${phone}`);
  const username = input.username?.trim();
  if (username) lines.push(`Username: ${username}`);
  const handle = input.handle?.trim();
  if (handle && handle !== username) lines.push(`Handle: ${handle}`);
  const url = input.url?.trim() ?? "";
  return {
    title: name,
    text: lines.join("\n"),
    ...(url ? { url } : {}),
  };
}

export interface LinkPreviewShareInput {
  url: string;
  title?: string | null;
  description?: string | null;
  siteName?: string | null;
}

export function buildLinkPreviewSharePayload(
  input: LinkPreviewShareInput,
): SharePayload {
  const url = input.url?.trim() ?? "";
  const title =
    input.title?.trim() || input.siteName?.trim() || url || "Link";
  const description = input.description?.trim() ?? "";
  const text = description ? `${title}\n${description}` : title;
  return {
    title,
    text,
    ...(url ? { url } : {}),
  };
}

export interface ChatShareInput {
  chatId: string;
  title?: string | null;
  preview?: string | null;
  origin?: string | null;
}

export function buildChatSharePayload(input: ChatShareInput): SharePayload {
  const title = input.title?.trim() || "Chat";
  const preview = input.preview?.trim() ?? "";
  const text = preview ? `${title}\n${preview}` : title;
  return {
    title,
    text,
    url: chatPermalink(input.chatId, input.origin),
  };
}
