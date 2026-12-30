import type { MediaKind, MediaRef } from "@ppipac/contracts";

import {
  mediaErrorMessage,
  mediaFileCardCopy,
  mediaKindForFile,
  type MediaFallbackKind,
} from "@/lib/media";
import type { OutboxPendingFile } from "@/lib/outbox";

/** An attachment chosen in a composer but not sent yet. */
export interface DraftAttachment {
  file: File;
  kind: MediaKind | null;
  viewOnce: boolean;
}

export interface ComposerDraft {
  text: string;
  attachment: DraftAttachment | null;
}

/**
 * Kept in memory per composer, next to the text draft, so looking at another
 * chat does not lose the chosen file. Nothing is written to disk before Send:
 * after a reload only the outbox can hold a file, never both.
 */
const attachments = new Map<string, DraftAttachment>();
const held = new Map<string, Promise<ComposerDraft | null>>();

export function readDraftAttachment(key: string | undefined): DraftAttachment | null {
  return key ? (attachments.get(key) ?? null) : null;
}

export function writeDraftAttachment(
  key: string | undefined,
  attachment: DraftAttachment | null,
): void {
  if (!key) return;
  if (attachment) attachments.set(key, attachment);
  else attachments.delete(key);
}

/**
 * Take a draft out while it is being handed over (scheduling waits for the
 * upload). A composer opened for the same chat meanwhile starts empty, so the
 * message cannot be sent a second time. `accepted` tells whether it went
 * through; if not, {@link heldDraft} gives the draft back.
 */
export function holdDraft(
  key: string | undefined,
  draft: ComposerDraft,
  accepted: Promise<boolean>,
): void {
  if (!key) return;
  attachments.delete(key);
  const outcome = accepted
    .catch(() => false)
    .then((ok) => {
      if (held.get(key) === outcome) held.delete(key);
      if (ok) return null;
      if (draft.attachment && !attachments.has(key)) {
        attachments.set(key, draft.attachment);
      }
      return draft;
    });
  held.set(key, outcome);
}

/** The draft in transit for `key`: resolves to it if it has to come back. */
export function heldDraft(
  key: string | undefined,
): Promise<ComposerDraft | null> | null {
  return key ? (held.get(key) ?? null) : null;
}

export function clearDraftAttachments(): void {
  attachments.clear();
  held.clear();
}

/* -------------------------------------------------------------------------- */
/* Serialization / file card copy (parity with mobile staged drafts)          */
/* -------------------------------------------------------------------------- */

/**
 * Metadata stored in the outbox for an attachment that has not been uploaded
 * yet. Never includes the `File` bytes: the blob lives in IndexedDB instead.
 */
export type SerializedDraftAttachment = OutboxPendingFile;

export function serializeDraftAttachment(
  attachment: DraftAttachment,
): SerializedDraftAttachment {
  return {
    name: attachment.file.name,
    mime_type: attachment.file.type || "application/octet-stream",
    kind: attachment.kind ?? mediaKindForFile(attachment.file),
    view_once: attachment.viewOnce,
    size_bytes: Number.isFinite(attachment.file.size)
      ? Math.max(0, attachment.file.size)
      : 0,
  };
}

function draftAttachmentKindLabel(kind: MediaRef["kind"]): string {
  switch (kind) {
    case "image":
      return "Photo";
    case "video":
      return "Video";
    case "audio":
      return "Audio";
    case "document":
      return "Document";
    case "sticker":
      return "Sticker";
  }
}

/**
 * Compact file-card copy for a staged attachment, matching mobile
 * `mediaFileCardCopy`: never repeats the kind label and hides `0 B`.
 */
export function draftAttachmentCopy(
  attachment: DraftAttachment,
  fallbackLabel?: string,
): { title: string; subtitle: string } {
  const kind = attachment.kind ?? mediaKindForFile(attachment.file);
  const media = {
    kind,
    file_name: attachment.file.name || null,
    size_bytes: attachment.file.size,
    duration_ms: null,
  } satisfies Pick<MediaRef, "kind" | "file_name" | "size_bytes" | "duration_ms">;
  return mediaFileCardCopy(media, fallbackLabel ?? draftAttachmentKindLabel(kind));
}

/** Friendly error copy for a failed attachment upload (never leaks internals). */
export function draftAttachmentError(
  cause: unknown,
  fallbackKind: MediaFallbackKind = "load",
): string {
  return mediaErrorMessage(cause, fallbackKind);
}
