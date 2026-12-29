import type { MediaKind, MediaRef } from "@ppipac/contracts";

import type { UploadAsset } from "./types";
import type { UploadState } from "./upload-preview";

/** The parts of a staged attachment these rules read. */
export interface StagedLike {
  key: string;
  media: MediaRef | null;
  /** The local file, kept from the moment the attachment is picked. */
  file?: UploadAsset;
  name: string;
  kind: MediaKind;
  voiceNote?: boolean;
  /** Set once Send was pressed; the message keeps it however often it is tried. */
  clientId?: string;
  upload: UploadState;
}

/** One unsent attachment as it is remembered for its chat. */
export interface StagedDraftItem {
  name: string;
  kind: MediaKind;
  voiceNote?: boolean;
  media?: MediaRef;
  file?: UploadAsset;
  clientId?: string;
}

/** A send that was being saved when this draft was written. */
export interface DraftSending {
  /** The field's text, carried by the message with `clientId`. */
  text: string;
  clientId: string;
}

export interface StagedDraft {
  items: StagedDraftItem[];
  viewOnce: boolean;
  sending?: DraftSending;
}

/**
 * What of a stored draft is still unsent. The app may have been closed after
 * messages were queued but before the composer let go of them; those are in the
 * outbox and must not be offered for sending again.
 */
export function withoutQueued(
  draft: StagedDraft,
  queued: ReadonlySet<string>,
): { items: StagedDraftItem[]; viewOnce: boolean; textSent: boolean } {
  const items = draft.items.filter(
    (item) => !item.clientId || !queued.has(item.clientId),
  );
  const textSent = Boolean(draft.sending && queued.has(draft.sending.clientId));
  // View once belongs to the message that carries the text.
  return { items, viewOnce: draft.viewOnce && !textSent, textSent };
}

/**
 * Whether Send can carry this attachment: it is on the server, or its file is
 * on the phone and has not been refused. A running upload counts, because the
 * outbox finishes it.
 */
export function isSendableStaged(item: StagedLike): boolean {
  if (item.media) return true;
  return item.file !== undefined && item.upload.phase !== "failed";
}

/** The strip after a send: what left is gone, everything else stays. */
export function withoutSent<T extends { key: string }>(
  current: readonly T[],
  sentKeys: readonly string[],
): T[] {
  return current.filter((item) => !sentKeys.includes(item.key));
}

/**
 * The field after a queued send was saved. Text typed while the files were
 * being copied is the next message, so only the part that was sent goes.
 */
export function textAfterSend(live: string, sent: string): string {
  if (live === sent) return "";
  return live.startsWith(sent) ? live.slice(sent.length).trimStart() : live;
}

export interface UploadSummary {
  /** 1-based position of the file being uploaded. */
  index: number;
  total: number;
  /** Percent of that file. */
  progress: number;
}

/** What the upload line says, or null when nothing in the strip is uploading. */
export function uploadSummary(
  staged: readonly StagedLike[],
): UploadSummary | null {
  const own = staged.filter((item) => item.file !== undefined);
  const at = own.findIndex((item) => item.upload.phase === "uploading");
  if (at === -1) return null;
  return {
    index: at + 1,
    total: own.length,
    progress: Math.round(own[at]!.upload.progress * 100),
  };
}

export function toStagedDraft(
  staged: readonly StagedLike[],
  viewOnce: boolean,
  sending: DraftSending | null = null,
): StagedDraft {
  return {
    ...(sending ? { sending } : {}),
    viewOnce: viewOnce && staged.length > 0,
    items: staged.map((item) => ({
      name: item.name,
      kind: item.kind,
      ...(item.voiceNote ? { voiceNote: true } : {}),
      ...(item.media ? { media: item.media } : {}),
      ...(item.file ? { file: item.file } : {}),
      ...(item.clientId ? { clientId: item.clientId } : {}),
    })),
  };
}

/** Browser handles die with the page, so they are not worth storing. */
function storable(item: StagedDraftItem): boolean {
  if (item.media) return true;
  const file = item.file;
  return Boolean(file && !file.file && !/^(blob|data):/i.test(file.uri));
}

export function encodeStagedDrafts(
  drafts: ReadonlyMap<string, StagedDraft>,
): string {
  const out: Record<string, StagedDraft> = {};
  for (const [chatId, draft] of drafts) {
    const items = draft.items.filter(storable).map((item) => {
      if (!item.file?.file) return item;
      const { file: _file, ...rest } = item;
      return rest;
    });
    if (items.length > 0 || draft.sending) {
      out[chatId] = { ...draft, items };
    }
  }
  return JSON.stringify(out);
}

function validItem(value: unknown): value is StagedDraftItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<StagedDraftItem>;
  return (
    typeof item.name === "string" &&
    typeof item.kind === "string" &&
    (typeof item.media?.id === "string" || typeof item.file?.uri === "string")
  );
}

export function decodeStagedDrafts(
  raw: string | null,
): Map<string, StagedDraft> {
  const drafts = new Map<string, StagedDraft>();
  if (!raw) return drafts;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return drafts;
    for (const [chatId, value] of Object.entries(parsed)) {
      const draft = value as Partial<StagedDraft> | null;
      if (!draft || !Array.isArray(draft.items)) continue;
      const items = draft.items.filter(validItem);
      const sending =
        typeof draft.sending?.text === "string" &&
        typeof draft.sending.clientId === "string"
          ? draft.sending
          : null;
      if (items.length > 0 || sending) {
        drafts.set(chatId, {
          items,
          viewOnce: draft.viewOnce === true,
          ...(sending ? { sending } : {}),
        });
      }
    }
  } catch {
    // A damaged document only loses unsent attachments.
  }
  return drafts;
}

export interface StagedDraftStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<unknown>;
  removeItem(key: string): Promise<unknown>;
}

export const STAGED_DRAFTS_KEY = "ppipac.stagedDrafts.v1";

/**
 * Unsent attachments per chat, in memory and on disk, so leaving the chat or
 * losing the app does not drop them. A chat is only ever given its own.
 */
export function createStagedDraftStore(
  storage: StagedDraftStorage,
  /** False only when the local file is known to be gone. */
  fileExists: (uri: string) => Promise<boolean> = async () => true,
) {
  let drafts: Map<string, StagedDraft> | null = null;
  let loading: Promise<Map<string, StagedDraft>> | null = null;
  let writes: Promise<unknown> = Promise.resolve();
  const submissions = new Map<string, Promise<unknown>>();

  function load(): Promise<Map<string, StagedDraft>> {
    if (drafts) return Promise.resolve(drafts);
    loading ??= storage
      .getItem(STAGED_DRAFTS_KEY)
      .catch(() => null)
      .then((raw) => (drafts ??= decodeStagedDrafts(raw)));
    return loading;
  }

  function persist(current: Map<string, StagedDraft>): Promise<unknown> {
    const value = encodeStagedDrafts(current);
    writes = writes
      .then(() => storage.setItem(STAGED_DRAFTS_KEY, value))
      .catch(() => undefined);
    return writes;
  }

  return {
    /** What this chat still holds. Waits for a send that is being saved. */
    async read(chatId: string): Promise<StagedDraft | null> {
      await submissions.get(chatId)?.catch(() => undefined);
      const draft = (await load()).get(chatId);
      if (!draft) return null;
      const kept: StagedDraftItem[] = [];
      for (const item of draft.items) {
        if (
          item.media ||
          (item.file && (await fileExists(item.file.uri).catch(() => true)))
        ) {
          kept.push(item);
        }
      }
      return kept.length > 0 || draft.sending ? { ...draft, items: kept } : null;
    },
    async save(chatId: string, draft: StagedDraft): Promise<void> {
      const current = await load();
      if (draft.items.length === 0 && !draft.sending) {
        if (!current.delete(chatId)) return;
      } else {
        current.set(chatId, draft);
      }
      await persist(current);
    },
    /**
     * A queued message was delivered: whatever the draft still holds of it goes.
     * Returns the text it carried, or null when the text was not in it.
     */
    async release(chatId: string, clientId: string): Promise<string | null> {
      const current = await load();
      const draft = current.get(chatId);
      if (!draft) return null;
      const left = withoutQueued(draft, new Set([clientId]));
      if (left.items.length === draft.items.length && !left.textSent) return null;
      const { sending, ...rest } = draft;
      await this.save(chatId, {
        ...rest,
        items: left.items,
        viewOnce: left.viewOnce,
        ...(sending && !left.textSent ? { sending } : {}),
      });
      return left.textSent ? (sending?.text ?? null) : null;
    },
    /** A composer opened meanwhile must not show attachments that are leaving. */
    trackSubmission(chatId: string, submission: Promise<unknown>): void {
      submissions.set(chatId, submission);
      const done = () => {
        if (submissions.get(chatId) === submission) submissions.delete(chatId);
      };
      submission.then(done, done);
    },
    /** The send of this chat that is being saved right now, if any. */
    submission(chatId: string): Promise<unknown> | null {
      return submissions.get(chatId) ?? null;
    },
    async clear(): Promise<void> {
      drafts = new Map();
      submissions.clear();
      writes = writes
        .then(() => storage.removeItem(STAGED_DRAFTS_KEY))
        .catch(() => undefined);
      await writes;
    },
  };
}
