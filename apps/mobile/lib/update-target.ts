/**
 * Decides whether this build is allowed to replace itself with an APK from the
 * user's server.
 *
 * The check is deliberately dumb and testable: Expo Go, web previews and Metro
 * dev builds must never attempt an install, because they either cannot install
 * packages or would fight the dev server. Everything else on Android is a real
 * APK that can install a newer copy over itself.
 *
 * `executionEnvironment` from expo-constants is *not* used here: it is
 * hard-coded to "bare" on Android builds that do not ship expo-updates, which
 * includes our release APKs, so keying off it silently disabled self-update.
 */
export interface BuildTargetFacts {
  platform: string;
  /** React Native's global `__DEV__`. */
  dev: boolean | undefined;
  /** Android package id, e.g. `dev.ppipac.mobile`. */
  applicationId: string | null | undefined;
}

export function shouldSelfUpdate({
  platform,
  dev,
  applicationId,
}: BuildTargetFacts): boolean {
  if (platform !== "android") return false;
  // Only a production bundle may replace itself; a Metro dev build would be
  // overwritten and then immediately disagree with the dev server.
  if (dev) return false;
  const id = applicationId?.trim();
  if (!id) return false;
  return id !== "host.exp.exponent";
}
