/**
 * The honest answer to "why is this app not updating?", in two strings.
 *
 * Both update paths only ever reported success: the APK gate offered a prompt
 * (or stayed quiet when the release was optional and snoozed) and the
 * JavaScript path swallowed its errors into `console.warn`. When a build's
 * `runtimeVersion` is older than the newest APK, `expo-updates` is offered
 * nothing at all — by design — so the app looked up to date while the
 * JavaScript was months old.
 *
 * The values below are the ones that settle that question without logcat:
 * which runtime the running build targets, which bundle is actually executing,
 * and whether the last check found anything or failed. Kept pure (no Expo
 * import) so the formatting and the "too old" rule can be tested in Node.
 */
import { compareVersions } from "./update-manifest";

/** The running APK, as the app knows it. */
export interface AppBuildFacts {
  version: string;
  /** Android `versionCode`; `0` when it cannot be read (web, Expo Go). */
  buildNumber: number;
  /** `runtimeVersion` compiled into the APK (`Constants.expoConfig`). */
  configRuntime: string | null;
}

/** What `expo-updates` says about the JavaScript that is running. */
export interface OtaRuntimeFacts {
  /** `Updates.isEnabled`. */
  enabled: boolean;
  /** `Updates.runtimeVersion` — the runtime the running update belongs to. */
  runtimeVersion: string | null;
  /** `Updates.channel`; `null` unless EAS-style channels are configured. */
  channel: string | null;
  /** `Updates.updateId`; `null` when the bundled JavaScript is running. */
  updateId: string | null;
  embeddedLaunch: boolean;
  /** `Updates.createdAt` in epoch ms, or `null` when unknown. */
  publishedAt: number | null;
  /** `useUpdates().downloadedUpdate.updateId` — fetched, waiting for a restart. */
  pendingUpdateId: string | null;
  launchDurationMs: number | null;
  /** Set only for an emergency launch (the bundled JS was used as a fallback). */
  emergencyReason: string | null;
}

/** The last check this device made, persisted across launches. */
export interface OtaHistory {
  /** Epoch ms of the last check, or `null` when it never ran. */
  lastCheckAt: number | null;
  /**
   * `UpdateCheckResultNotAvailableReason` when the server offered nothing:
   * `noUpdateAvailableOnServer`, `updateRejectedBySelectionPolicy`,
   * `updatePreviouslyFailed`, …
   */
  lastReason: string | null;
  /** The message a check or download threw, or `null` when it succeeded. */
  lastError: string | null;
}

/** The newest APK the server advertises, even when this build already has it. */
export interface ApkReleaseFacts {
  version: string;
  versionCode: number;
  required: boolean;
}

export interface DiagnosticsInput {
  app: AppBuildFacts;
  ota: OtaRuntimeFacts;
  history: OtaHistory;
  apk: ApkReleaseFacts | null;
  /** Epoch ms "now", passed in so the copy is deterministic in tests. */
  now: number;
}

/** One line of the expandable detail block. */
export interface DiagnosticRow {
  label: string;
  value: string;
}

export const EMPTY_OTA_HISTORY: OtaHistory = {
  lastCheckAt: null,
  lastReason: null,
  lastError: null,
};

/** `67cc139e-…` → `67cc139e`; a UUID is too long for a phone line. */
export function shortUpdateId(id: string | null | undefined): string | null {
  const clean = id?.trim();
  if (!clean) return null;
  return clean.length <= 8 ? clean : clean.slice(0, 8);
}

/**
 * The runtime the running JavaScript belongs to. `Updates.runtimeVersion` is
 * authoritative; the compiled one is only a fallback for builds where the
 * module could not report it.
 */
export function currentRuntime(input: DiagnosticsInput): string | null {
  const fromUpdates = input.ota.runtimeVersion?.trim();
  if (fromUpdates) return fromUpdates;
  const fromConfig = input.app.configRuntime?.trim();
  return fromConfig ? fromConfig : null;
}

/** `just now`, `4 min ago`, `3 h ago`, `2 d ago`, or `never`. */
export function formatAge(at: number | null, now: number): string {
  if (at === null || !Number.isFinite(at) || !Number.isFinite(now)) {
    return "never";
  }
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

/** `2026-12-14 09:12Z` — compact, unambiguous and screenshot-friendly. */
export function formatStamp(at: number | null): string {
  if (at === null || !Number.isFinite(at)) return "never";
  return `${new Date(at).toISOString().slice(0, 16).replace("T", " ")}Z`;
}

/**
 * What JavaScript is executing: the bundled one, a downloaded update, or a
 * downloaded update that is still waiting for a restart.
 */
export function javascriptLabel(ota: OtaRuntimeFacts): string {
  if (!ota.enabled) return "JS off";
  const running = shortUpdateId(ota.updateId);
  const pending = shortUpdateId(ota.pendingUpdateId);
  const waiting = pending && pending !== running ? pending : null;
  if (ota.embeddedLaunch || !running) {
    return waiting ? `JS bundled, ${waiting} ready` : "JS bundled";
  }
  return waiting ? `JS ${running}, ${waiting} ready` : `JS ${running}`;
}

/**
 * The quiet line Settings shows all the time. It must fit on one phone line
 * and still answer the three questions a screenshot has to settle: which
 * runtime, which bundle, and did the app even ask.
 *
 * `v0.5.0 (35) · runtime 0.5.0 · JS bundled · checked 4 min ago`
 */
export function diagnosticsLine(input: DiagnosticsInput): string {
  const build = input.app.buildNumber > 0 ? ` (${input.app.buildNumber})` : "";
  const parts = [
    `ppipac ${input.app.version}${build}`,
    `runtime ${currentRuntime(input) ?? "unknown"}`,
    javascriptLabel(input.ota),
    input.history.lastCheckAt === null
      ? "no check yet"
      : `checked ${formatAge(input.history.lastCheckAt, input.now)}`,
  ];
  if (input.history.lastError) parts.push("check failed");
  return parts.join(" · ");
}

/** Why the newest JavaScript cannot land on this build. */
export interface RuntimeGap {
  /** The runtime the running APK targets, e.g. `0.5.0`. */
  running: string;
  /** The newest APK's version, e.g. `0.6.0`. */
  newest: string;
  versionCode: number;
  required: boolean;
}

/**
 * `null` when this build can still receive the newest JavaScript.
 *
 * A newer APK is not enough on its own: every release here bumps
 * `runtimeVersion` together with `versionCode`, and `expo-updates` only serves
 * a bundle to the runtime it was exported for. So a build whose runtime is
 * behind the newest APK is told to install the APK, instead of being shown a
 * permanent "up to date".
 */
export function runtimeGap(input: DiagnosticsInput): RuntimeGap | null {
  const { apk } = input;
  if (!apk) return null;
  const build = input.app.buildNumber;
  const newerBuild =
    build > 0 && apk.versionCode > 0
      ? apk.versionCode > build
      : compareVersions(apk.version, input.app.version) > 0;
  if (!newerBuild) return null;
  const running = currentRuntime(input);
  if (!running) return null;
  // Same version, or a runtime scheme that cannot be compared: claim nothing.
  if (compareVersions(apk.version, running) <= 0) return null;
  return {
    running,
    newest: apk.version,
    versionCode: apk.versionCode,
    required: apk.required,
  };
}

/** The sentence that replaces a false "up to date". */
export function runtimeGapCopy(gap: RuntimeGap): string {
  const apk =
    gap.versionCode > 0 ? `APK ${gap.newest} (${gap.versionCode})` : `APK ${gap.newest}`;
  return `This build is too old for the current JavaScript. Install ${apk} to keep getting updates.`;
}

/** Every value behind the quiet line, for the expanded block. */
export function diagnosticRows(input: DiagnosticsInput): DiagnosticRow[] {
  const { app, ota, history, apk } = input;
  const build = app.buildNumber > 0 ? ` (${app.buildNumber})` : "";
  const check = history.lastCheckAt === null
    ? "never"
    : `${formatStamp(history.lastCheckAt)}${history.lastReason ? ` · ${history.lastReason}` : ""}`;
  const rows: DiagnosticRow[] = [
    { label: "App", value: `ppipac ${app.version}${build}` },
    { label: "Runtime", value: currentRuntime(input) ?? "unknown" },
    { label: "JavaScript", value: javascriptLabel(ota) },
    { label: "Update id", value: ota.updateId ?? "none (bundled)" },
    { label: "Channel", value: ota.channel ?? "none" },
    {
      label: "Published",
      value: ota.publishedAt === null ? "—" : formatStamp(ota.publishedAt),
    },
    { label: "Last check", value: check },
    { label: "Last error", value: history.lastError ?? "none" },
    {
      label: "Newest APK",
      value: apk
        ? `${apk.version}${apk.versionCode > 0 ? ` (${apk.versionCode})` : ""} · ${
            apk.required ? "required" : "optional"
          }`
        : "unknown",
    },
    {
      label: "Launch",
      value:
        ota.launchDurationMs === null ? "unknown" : `${ota.launchDurationMs} ms`,
    },
  ];
  if (ota.emergencyReason) {
    rows.push({ label: "Emergency", value: ota.emergencyReason });
  }
  return rows;
}

/**
 * Read the persisted check history. Anything malformed is empty history: a
 * corrupt row can only cost one screenshot's worth of detail, never a claim.
 */
export function parseOtaHistory(raw: string | null | undefined): OtaHistory {
  if (typeof raw !== "string" || raw.trim() === "") return { ...EMPTY_OTA_HISTORY };
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ...EMPTY_OTA_HISTORY };
  }
  if (!data || typeof data !== "object") return { ...EMPTY_OTA_HISTORY };
  const record = data as Record<string, unknown>;
  const at =
    typeof record.lastCheckAt === "number" && Number.isFinite(record.lastCheckAt)
      ? record.lastCheckAt
      : null;
  const reason =
    typeof record.lastReason === "string" && record.lastReason.trim() !== ""
      ? record.lastReason
      : null;
  const error =
    typeof record.lastError === "string" && record.lastError.trim() !== ""
      ? record.lastError
      : null;
  return { lastCheckAt: at, lastReason: reason, lastError: error };
}

export function serializeOtaHistory(history: OtaHistory): string {
  return JSON.stringify({
    lastCheckAt: history.lastCheckAt,
    lastReason: history.lastReason,
    lastError: history.lastError,
  } satisfies OtaHistory);
}
