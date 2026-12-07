/**
 * Pure update-manifest logic, split out from `app-update.ts` so it can be
 * tested in Node without loading Expo native modules.
 *
 * The manifest is served by the user's own ppipac server at
 * `<server>/downloads/latest.json`:
 *
 * ```json
 * { "version": "0.2.1", "versionCode": 4, "apk_url": "https://…/app.apk",
 *   "sha256": "…", "notes": "…", "required": false }
 * ```
 *
 * `required` defaults to `true`: a manifest that does not say anything is a
 * mandatory drop, which is what every release up to 0.4.12 was. Cosmetic
 * builds (an icon change, new copy) set `"required": false` and the app offers
 * an Install/Later prompt instead of blocking.
 */

export interface MobileUpdate {
  version: string;
  versionCode: number;
  apk_url: string;
  sha256?: string;
  notes?: string;
  /** A blocked app until the installer runs. False offers "Later". */
  required: boolean;
}

export interface UpdateContext {
  /** `versionCode` of the running APK; 0 when unknown (Expo Go, web). */
  currentCode: number;
  /** Human version of the running app, used only when the code is unknown. */
  currentVersion: string;
}

/**
 * Turn a manifest `apk_url` into a download URL. Relative paths (preferred)
 * resolve against the server that served the manifest; absolute URLs are kept
 * for older manifests that pointed at a public domain.
 */
export function resolveApkUrl(apkUrl: string, serverUrl: string): string {
  if (/^https?:\/\//i.test(apkUrl)) return apkUrl;
  const base = serverUrl.replace(/\/+$/, "");
  return `${base}${apkUrl.startsWith("/") ? "" : "/"}${apkUrl}`;
}

export function compareVersions(a: string, b: string): number {
  const left = a.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const right = b.split(".").map((part) => Number.parseInt(part, 10) || 0);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/**
 * Accept only an absolute http(s) manifest for an app. Anything else is
 * treated as "no update", never as an error the user has to care about.
 */
export function parseUpdateManifest(data: unknown): MobileUpdate | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (typeof record.version !== "string" || record.version.trim() === "") {
    return null;
  }
  if (
    typeof record.apk_url !== "string" ||
    !/^(https?:\/\/|\/(?!\/))/i.test(record.apk_url)
  ) {
    return null;
  }
  const versionCode = Number(record.versionCode ?? 0);
  // `mandatory` was the name floated before the field existed; accept it so a
  // hand-written manifest does not silently become optional.
  const optional =
    record.required === false || record.mandatory === false;
  return {
    version: record.version,
    versionCode: Number.isFinite(versionCode) ? versionCode : 0,
    apk_url: record.apk_url,
    required: !optional,
    ...(typeof record.sha256 === "string" && record.sha256
      ? { sha256: record.sha256 }
      : {}),
    ...(typeof record.notes === "string" && record.notes
      ? { notes: record.notes }
      : {}),
  };
}

/**
 * Decide whether a manifest is strictly newer than the running build. A
 * positive `versionCode` is authoritative (Android never ships two builds with
 * the same code); the semantic version is only a fallback for builds where
 * `versionCode` could not be read.
 */
export function selectUpdate(
  manifest: MobileUpdate | null,
  context: UpdateContext,
): MobileUpdate | null {
  if (!manifest) return null;
  if (manifest.versionCode > 0 && context.currentCode > 0) {
    return manifest.versionCode > context.currentCode ? manifest : null;
  }
  return compareVersions(manifest.version, context.currentVersion) > 0
    ? manifest
    : null;
}
