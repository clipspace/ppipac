/**
 * The two decisions behind the short "update" notice, kept pure so they can
 * be tested without Expo: whether an update deserves a notice at all, and
 * what its one line says.
 *
 * The posting itself (channel, permission, persistence) lives in
 * `lib/push.ts`; the update check that finds the update lives in
 * `components/update-gate.tsx`.
 */

export type UpdateNoticeKind = "available" | "ready";

export interface UpdateNoticeDecision {
  /** The "Automatic updates" preference. Off means no notice at all. */
  autoUpdate: boolean;
  /** Stable id of this update, e.g. `apk:37` or `js:<update id>`. */
  id: string | null;
  /** The id of the last update that was announced, persisted by the caller. */
  lastNotified: string | null;
}

/**
 * Whether to post a notice: only for a known update that was not announced
 * yet, and only while automatic updates are on. A dismissed notice is not
 * reposted because the id is already remembered; a newer update has a new id.
 */
export function shouldNotifyUpdate({
  autoUpdate,
  id,
  lastNotified,
}: UpdateNoticeDecision): boolean {
  if (!autoUpdate) return false;
  const value = id?.trim() ?? "";
  if (value.length === 0) return false;
  return value !== lastNotified;
}

/** The notice body; deliberately shorter than a message preview. */
export function updateNoticeBody(kind: UpdateNoticeKind): string {
  return kind === "ready" ? "Update ready to install" : "Update available";
}

/**
 * The id dedupe compares, namespaced by source so an APK versionCode can
 * never collide with a JS update id. `null` when there is nothing to name.
 */
export function updateNoticeId(
  source: "apk" | "js",
  value: string | number | null | undefined,
): string | null {
  if (value === null || value === undefined) return null;
  const id = String(value).trim();
  return id.length === 0 ? null : `${source}:${id}`;
}
