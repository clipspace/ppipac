import * as FileSystem from "expo-file-system/legacy";

import { kv } from "./kv";
import { readDraft, saveDraft } from "./local-prefs";
import { createStagedDraftStore } from "./staged-draft";

/** The app's unsent attachments, on the same device storage as text drafts. */
export const stagedDrafts = createStagedDraftStore(kv, async (uri) => {
  if (!uri.startsWith("file:")) return true;
  return (await FileSystem.getInfoAsync(uri)).exists;
});

/**
 * A queued message reached the server. If the app was closed before the
 * composer let go of it, its text and file are still stored as a draft.
 */
export async function releaseSentDraft(
  chatId: string,
  clientId: string,
): Promise<void> {
  const text = await stagedDrafts.release(chatId, clientId);
  if (text && (await readDraft(chatId)) === text) await saveDraft(chatId, "");
}
