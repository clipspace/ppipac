import * as FileSystem from "expo-file-system/legacy";

import { kv } from "./kv";
import { createStagedDraftStore } from "./staged-draft";

/** The app's unsent attachments, on the same device storage as text drafts. */
export const stagedDrafts = createStagedDraftStore(kv, async (uri) => {
  if (!uri.startsWith("file:")) return true;
  return (await FileSystem.getInfoAsync(uri)).exists;
});
