import type { MediaRef } from "@ppipac/contracts";

/**
 * Lets the outbox finish an upload the composer already started.
 *
 * Pressing Send during an upload queues the message in the outbox at once, so
 * it survives leaving the chat and an app restart. While the app stays alive
 * the outbox should wait for the bytes already in flight instead of sending the
 * same file a second time. Everything here is in memory only: after a restart
 * the outbox simply uploads its own copy.
 */
const running = new Map<string, Promise<MediaRef>>();
const claimed = new Map<string, Promise<MediaRef>>();
/** Uploads of drafts that are never sent must not pile up. */
const MAX_REMEMBERED = 40;

/** Remember an upload under the local file it reads. A failed one is dropped. */
export function rememberUpload(
  uri: string,
  upload: Promise<MediaRef>,
): Promise<MediaRef> {
  running.delete(uri);
  running.set(uri, upload);
  for (const oldest of running.keys()) {
    if (running.size <= MAX_REMEMBERED) break;
    running.delete(oldest);
  }
  upload.catch(() => {
    if (running.get(uri) === upload) running.delete(uri);
  });
  return upload;
}

/** This file's upload, running or finished, unless a message already took it. */
export function rememberedUpload(uri: string): Promise<MediaRef> | null {
  return running.get(uri) ?? null;
}

/** Tie the file's upload to the one message that will carry it. */
export function handOffUpload(clientId: string, uri: string): void {
  const upload = running.get(uri);
  if (!upload) return;
  running.delete(uri);
  claimed.set(clientId, upload);
}

/**
 * The handed-over upload's result, or null when there is none or it failed; the
 * caller then uploads its own copy. Each hand-off is used at most once.
 */
export async function takeHandedUpload(
  clientId: string,
): Promise<MediaRef | null> {
  const upload = claimed.get(clientId);
  if (!upload) return null;
  claimed.delete(clientId);
  try {
    return await upload;
  } catch {
    return null;
  }
}

/** The file went out with its uploaded media; a later message uploads anew. */
export function forgetUpload(uri: string): void {
  running.delete(uri);
}

export function forgetUploads(): void {
  running.clear();
  claimed.clear();
}
