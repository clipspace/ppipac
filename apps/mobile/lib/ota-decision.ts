/**
 * Pure decision for a JavaScript update check.
 *
 * Kept apart from `ota.ts` so tests can run without the native
 * `expo-updates` module: importing that module in a Node process throws.
 *
 * expo-updates compares the server manifest with the *running* bundle, not the
 * already-downloaded pending one. While a bundle is pending, every check would
 * look like a new update unless this is decided before fetching.
 */
export type JsUpdateDecision = "already-pending" | "download" | "none";

export function decideJsUpdate(state: {
  /** `Updates.useUpdates().isUpdatePending` — a bundle waits for a restart. */
  pending: boolean;
  /** `checkForUpdateAsync().isAvailable`. */
  available: boolean;
}): JsUpdateDecision {
  if (state.pending) return "already-pending";
  return state.available ? "download" : "none";
}
