import type { MediaKind } from "@ppipac/contracts";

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
