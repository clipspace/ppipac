/**
 * Device color scheme: System / Light / Dark preference, pure resolver,
 * file persistence and the live store that drives `lib/theme.ts`.
 *
 * Canonical key: `appearanceScheme` in `ppipac-m3-scheme.txt` with values
 * `system | light | dark`, default `system`. Legacy appearance/palette files
 * are deleted without reading their values; the app then runs as `system`.
 * Unknown OS scheme falls back to Light (docs/M3-DESIGN.md §7).
 */

import { Appearance } from "react-native";
import { File, Paths } from "expo-file-system";

import type { M3Scheme } from "./m3";

export type { M3Scheme };
export type SchemePreference = "system" | "light" | "dark";

/** The order the segmented control draws. */
export const SCHEME_PREFERENCES: readonly SchemePreference[] = [
  "system",
  "light",
  "dark",
];

export const M3_SCHEME_FILE = "ppipac-m3-scheme.txt";

/** Old appearance/palette/scheme/onboarding files: dropped, never read. */
export const LEGACY_SCHEME_FILES: readonly string[] = [
  "ppipac-appearance-v2.txt",
  "ppipac-appearance.txt",
  "ppipac-palette.txt",
  "ppipac-scheme.txt",
  "ppipac-onboarded.txt",
];

/** Old kv keys from removed appearance extras. */
export const LEGACY_KV_KEYS: readonly string[] = [
  "ppipac.appearanceExtras.v1",
];

export function isSchemePreference(value: string): value is SchemePreference {
  return SCHEME_PREFERENCES.some((preference) => preference === value);
}

/** Trimmed membership test; anything unknown means "follow the device". */
export function parseSchemePreference(value: unknown): SchemePreference {
  if (typeof value !== "string") return "system";
  const stored = value.trim();
  return isSchemePreference(stored) ? stored : "system";
}

/**
 * `system` follows the device; a platform that cannot report a scheme (or
 * reports something unexpected) resolves to Light per the M3 spec.
 */
export function resolveScheme(
  preference: SchemePreference,
  systemScheme: M3Scheme | null | undefined,
): M3Scheme {
  if (preference === "light" || preference === "dark") return preference;
  return systemScheme === "dark" ? "dark" : "light";
}

function fileByName(name: string): File | null {
  try {
    return new File(Paths.document, name);
  } catch {
    return null;
  }
}

/** Read the canonical key only. Missing/unknown/corrupt means `system`. */
export function readSchemePreference(): SchemePreference {
  try {
    const file = fileByName(M3_SCHEME_FILE);
    if (!file || !file.exists) return "system";
    return parseSchemePreference(file.textSync());
  } catch {
    return "system";
  }
}

/** Persist the canonical preference. Returns whether the write stuck. */
export function writeSchemePreference(preference: SchemePreference): boolean {
  const normalized = parseSchemePreference(preference);
  try {
    const file = fileByName(M3_SCHEME_FILE);
    if (!file) return false;
    file.writeSync(normalized);
    return file.exists && parseSchemePreference(file.textSync()) === normalized;
  } catch {
    return false;
  }
}

/** Delete legacy appearance/palette/scheme/onboarding files without reading. */
export function cleanupLegacySchemeFiles(): void {
  for (const name of LEGACY_SCHEME_FILES) {
    try {
      const file = fileByName(name);
      if (file?.exists) file.delete();
    } catch {
      // A file the platform will not delete cannot revive an appearance mode:
      // the app never reads these names again.
    }
  }
}

/** Remove old appearance kv records; best effort, never blocks startup. */
export function cleanupLegacySchemePrefs(): void {
  void import("./settings")
    .then(({ kvStore }) => {
      for (const key of LEGACY_KV_KEYS) {
        try {
          const pending = kvStore.removeItem(key);
          if (pending && typeof pending.catch === "function") {
            void pending.catch(() => {});
          }
        } catch {
          // No kv store in a test or web smoke build.
        }
      }
    })
    .catch(() => {});
}

/* -------------------------------------------------------------------------- */
/* Live store                                                                 */
/* -------------------------------------------------------------------------- */

let initialized = false;
let preference: SchemePreference = "system";
let systemScheme: M3Scheme | null = null;
let resolved: M3Scheme = "light";
/** Live binding for components that read `scheme` during render. */
export let activeScheme: M3Scheme = "light";
let version = 0;
const listeners = new Set<() => void>();
let appearanceSubscription: { remove?: () => void } | null = null;

function notify(): void {
  for (const listener of listeners) listener();
}

function detectSystemScheme(): M3Scheme | null {
  try {
    const value = Appearance.getColorScheme();
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null;
  }
}

function ensureStore(): void {
  if (initialized) return;
  initialized = true;
  cleanupLegacySchemeFiles();
  cleanupLegacySchemePrefs();
  preference = readSchemePreference();
  systemScheme = detectSystemScheme();
  resolved = resolveScheme(preference, systemScheme);
  activeScheme = resolved;
  try {
    if (typeof Appearance.addChangeListener === "function") {
      appearanceSubscription = Appearance.addChangeListener((event) => {
        const next =
          event.colorScheme === "light" || event.colorScheme === "dark"
            ? event.colorScheme
            : null;
        systemScheme = next;
        const nextResolved = resolveScheme(preference, systemScheme);
        if (nextResolved !== resolved) {
          resolved = nextResolved;
          activeScheme = resolved;
          version += 1;
          notify();
        }
      });
    }
  } catch {
    // Web smoke build / tests without Appearance listener support.
  }
}

/** Start the store and subscribe to OS scheme changes; idempotent. */
export function initSchemeStore(): void {
  ensureStore();
}

export function getActiveScheme(): M3Scheme {
  ensureStore();
  return resolved;
}

export function getSchemePreference(): SchemePreference {
  ensureStore();
  return preference;
}

export function getThemeVersion(): number {
  ensureStore();
  return version;
}

export function subscribeTheme(listener: () => void): () => void {
  ensureStore();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Persist and apply the choice live, with no restart or reload prompt. */
export function setSchemePreference(next: SchemePreference): boolean {
  ensureStore();
  const normalized = parseSchemePreference(next);
  const written = writeSchemePreference(normalized);
  // Apply live even if storage is unavailable (web smoke build); persistence
  // is best-effort and the returned flag reports whether the write stuck.
  preference = normalized;
  resolved = resolveScheme(preference, systemScheme);
  activeScheme = resolved;
  version += 1;
  notify();
  return written;
}

/** Backwards-compatible name used by settings controls. */
export function applySchemePreference(next: SchemePreference): boolean {
  return setSchemePreference(next);
}

/** Test helper: forget the in-memory store so files are re-read. */
export function resetSchemeStoreForTests(): void {
  try {
    appearanceSubscription?.remove?.();
  } catch {
    // ignore
  }
  appearanceSubscription = null;
  initialized = false;
  preference = "system";
  systemScheme = null;
  resolved = "light";
  activeScheme = "light";
  version = 0;
  listeners.clear();
}
