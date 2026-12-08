/**
 * Pure copy for the JavaScript-update line in Settings.
 *
 * Kept apart from `ota.ts` so tests can run without the native
 * `expo-updates` module: importing that module in a Node process throws.
 */
export interface OtaFacts {
  /** `Updates.isEnabled` — false in Expo Go, dev builds and broken installs. */
  enabled: boolean;
  /** `Updates.isEmbeddedLaunch` — true when the bundled JS is running. */
  embeddedLaunch: boolean;
  /** `Updates.updateId` — the downloaded update that is running. */
  updateId: string | null;
  /** `Updates.createdAt` — when that update was published. */
  createdAt: Date | null;
}

export function otaStateLine(facts: OtaFacts): string {
  if (!facts.enabled) {
    return "JavaScript updates are off in this build, so only a new APK changes the app.";
  }
  if (facts.embeddedLaunch || !facts.updateId) {
    return "Running the JavaScript bundled with this build.";
  }
  const day = facts.createdAt?.toISOString().slice(0, 10);
  return day
    ? `Running a JavaScript update published ${day}.`
    : "Running a downloaded JavaScript update.";
}
