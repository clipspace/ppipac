"use client";
//Co-created by ai DeepSeek V4.1 Flash 1017
//Co-created by ai DeepSeek V4.1 Flash 1214

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  APPEARANCE_EXTRAS_STORAGE_KEY,
  DEFAULT_APPEARANCE_EXTRAS,
  parseAppearanceExtrasJson,
  parseAvatarShape,
  serializeAppearanceExtras,
  type AppearanceExtras,
  type AvatarShape,
} from "@/lib/appearance-choices";
import {
  APPEARANCE_CSS_VARS,
  APPEARANCE_SCHEME_STORAGE_KEY,
  APPEARANCE_STORAGE_KEY,
  LEGACY_APPEARANCE_SCHEME_STORAGE_KEY,
  LEGACY_APPEARANCE_STORAGE_KEY,
  appearanceAttributes,
  appearanceExtraAttributes,
  appearanceOwnsBackground,
  DEFAULT_APPEARANCE,
  DEFAULT_SCHEME_PREFERENCE,
  effectiveAppearanceTokens,
  migrateStoredAppearance,
  migrateStoredSchemePreference,
  resolveAppearance,
  resolveSchemePreference,
  tokensToCssVariables,
  type AppearanceMode,
  type AppearanceScheme,
  type SchemePreference,
} from "@/lib/appearance";
import {
  CUSTOM_PALETTE_STORAGE_KEY,
  PALETTE_STORAGE_KEY,
  parsePaletteSelection,
  type PaletteSelection,
} from "@/lib/palettes";
import {
  encodeCustomPalette,
  parseCustomPalette,
  type CustomPaletteChoice,
} from "@/lib/palette-custom";

export interface StoredAppearanceState {
  mode: AppearanceMode;
  schemePreference: SchemePreference;
  paletteSelection: PaletteSelection;
  customPalette: CustomPaletteChoice | null;
  extras: AppearanceExtras;
}

interface AppearanceContextValue extends StoredAppearanceState {
  /** Concrete resolved scheme (`system` follows the OS preference). */
  scheme: AppearanceScheme;
  setMode: (mode: AppearanceMode) => boolean;
  setSchemePreference: (preference: SchemePreference) => boolean;
  /** Backwards-compatible alias for the preference setter. */
  setScheme: (preference: SchemePreference) => boolean;
  setPaletteSelection: (selection: PaletteSelection) => boolean;
  saveCustomPalette: (choice: CustomPaletteChoice) => boolean;
  setWallpaper: (wallpaper: string | null) => boolean;
  setAvatarShape: (shape: AvatarShape) => boolean;
  setEmojiOnlyBackground: (enabled: boolean) => boolean;
}

const AppearanceContext = createContext<AppearanceContextValue | null>(null);

export function useAppearance(): AppearanceContextValue {
  const value = useContext(AppearanceContext);
  if (!value) {
    throw new Error("useAppearance must be used inside AppearanceProvider");
  }
  return value;
}

function safeStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function writeKey(key: string, value: string | null): boolean {
  try {
    const storage = safeStorage();
    if (!storage) return false;
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
    return true;
  } catch {
    // Not fatal: the choice still applies for this page, but callers can
    // show that it will not survive a reload (e.g. a full localStorage).
    return false;
  }
}

function readKey(key: string): string | null {
  try {
    return safeStorage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/** Reads the OS colour scheme through matchMedia; unavailable means dark. */
export function detectSystemScheme(): AppearanceScheme {
  try {
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: light)").matches
    ) {
      return "light";
    }
  } catch {
    // Ignore unavailable matchMedia.
  }
  return "dark";
}

function defaultStoredState(): StoredAppearanceState {
  return {
    mode: DEFAULT_APPEARANCE,
    schemePreference: DEFAULT_SCHEME_PREFERENCE,
    paletteSelection: null,
    customPalette: null,
    extras: { ...DEFAULT_APPEARANCE_EXTRAS },
  };
}

/**
 * Reads and migrates all stored appearance state. Safe in private modes; the
 * boot script has normally already applied and migrated the same keys.
 */
export function readStoredAppearance(): StoredAppearanceState & {
  scheme: AppearanceScheme;
} {
  const fallback = defaultStoredState();
  if (typeof document === "undefined") {
    return {
      ...fallback,
      scheme: resolveSchemePreference(fallback.schemePreference, "dark"),
    };
  }

  const storage = safeStorage();
  const root = document.documentElement;

  const modeMigration = migrateStoredAppearance(
    readKey(APPEARANCE_STORAGE_KEY),
    readKey(LEGACY_APPEARANCE_STORAGE_KEY),
  );
  if (modeMigration.writeV2) writeKey(APPEARANCE_STORAGE_KEY, modeMigration.mode);
  let mode = modeMigration.mode;
  if (!storage) {
    // Storage unavailable: trust what the boot script painted.
    const attributeMode = root.getAttribute("data-appearance");
    if (attributeMode) mode = resolveAppearance(attributeMode);
  }

  const schemeMigration = migrateStoredSchemePreference(
    readKey(APPEARANCE_SCHEME_STORAGE_KEY),
    readKey(LEGACY_APPEARANCE_SCHEME_STORAGE_KEY),
  );
  if (schemeMigration.writeV2) {
    writeKey(APPEARANCE_SCHEME_STORAGE_KEY, schemeMigration.preference);
  }
  const schemePreference = schemeMigration.preference;

  const storedCustomRaw = readKey(CUSTOM_PALETTE_STORAGE_KEY);
  const parsedCustom = storedCustomRaw
    ? parseCustomPalette(storedCustomRaw)
    : null;
  // Re-encode only valid custom choices so a half-written value falls back.
  const customPalette = parsedCustom;
  let paletteSelection = parsePaletteSelection(readKey(PALETTE_STORAGE_KEY));
  if (paletteSelection === "custom" && !customPalette) paletteSelection = null;

  const extras = parseAppearanceExtrasJson(
    readKey(APPEARANCE_EXTRAS_STORAGE_KEY),
  );

  const systemScheme = detectSystemScheme();
  return {
    mode,
    schemePreference,
    scheme: resolveSchemePreference(schemePreference, systemScheme),
    paletteSelection,
    customPalette,
    extras,
  };
}

/**
 * Applies a complete appearance state to `<html>` (attributes, inline palette
 * variables, wallpaper and theme-color). Exported for tests; the boot script
 * performs the same writes before React hydrates.
 */
export function applyAppearanceToDocument(
  state: StoredAppearanceState,
  scheme: AppearanceScheme,
  doc: Pick<Document, "documentElement" | "querySelector"> | null = typeof document ===
  "undefined"
    ? null
    : document,
): void {
  if (!doc) return;
  const root = doc.documentElement;
  for (const [name, value] of Object.entries({
    ...appearanceAttributes(state.mode, scheme),
    ...appearanceExtraAttributes(state.extras, state.mode),
  })) {
    root.setAttribute(name, value);
  }

  const hasCustomPalette = state.customPalette !== null;
  const paletteActive =
    state.mode === "ppipac" &&
    state.paletteSelection !== null &&
    (state.paletteSelection !== "custom" || hasCustomPalette);
  const tokens = effectiveAppearanceTokens(
    state.mode,
    scheme,
    paletteActive ? state.paletteSelection : null,
    state.customPalette,
  );
  const variables = tokensToCssVariables(tokens);
  for (const variable of Object.values(APPEARANCE_CSS_VARS)) {
    if (paletteActive) root.style.setProperty(variable, variables[variable]!);
    else root.style.removeProperty(variable);
  }
  if (paletteActive && state.paletteSelection) {
    root.setAttribute("data-palette", state.paletteSelection);
  } else {
    root.removeAttribute("data-palette");
  }

  if (state.extras.wallpaper && !appearanceOwnsBackground(state.mode)) {
    const escaped = state.extras.wallpaper.replace(/["\\]/g, "\\$&");
    root.style.setProperty("--appearance-wallpaper", `url("${escaped}")`);
  } else {
    root.style.removeProperty("--appearance-wallpaper");
  }

  const meta = doc.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"]',
  );
  if (meta) meta.content = tokens.paperSunk;
}

function paint(
  state: StoredAppearanceState,
  scheme: AppearanceScheme,
): void {
  applyAppearanceToDocument(state, scheme);
}

function persistExtras(extras: AppearanceExtras): boolean {
  return writeKey(APPEARANCE_EXTRAS_STORAGE_KEY, serializeAppearanceExtras(extras));
}

/**
 * Holds the appearance choice. `<html>` is already painted by the boot script
 * in app/layout.tsx, so there is no flash of the default theme; this provider
 * only keeps React state in step with what is on screen and writes changes.
 */
export function AppearanceProvider({ children }: { children: React.ReactNode }) {
  const [hydrated, setHydrated] = useState(false);
  const [mode, setModeState] = useState<AppearanceMode>(DEFAULT_APPEARANCE);
  const [schemePreference, setSchemePreferenceState] =
    useState<SchemePreference>(DEFAULT_SCHEME_PREFERENCE);
  const [systemScheme, setSystemScheme] = useState<AppearanceScheme>("dark");
  const [paletteSelection, setPaletteSelectionState] =
    useState<PaletteSelection>(null);
  const [customPalette, setCustomPaletteState] =
    useState<CustomPaletteChoice | null>(null);
  const [extras, setExtrasState] = useState<AppearanceExtras>({
    ...DEFAULT_APPEARANCE_EXTRAS,
  });
  const extrasRef = useRef(extras);

  useEffect(() => {
    extrasRef.current = extras;
  }, [extras]);

  const applyStored = useCallback(() => {
    const stored = readStoredAppearance();
    setModeState(stored.mode);
    setSchemePreferenceState(stored.schemePreference);
    setPaletteSelectionState(stored.paletteSelection);
    setCustomPaletteState(stored.customPalette);
    extrasRef.current = stored.extras;
    setExtrasState(stored.extras);
  }, []);

  useEffect(() => {
    applyStored();
    setSystemScheme(detectSystemScheme());
    setHydrated(true);
  }, [applyStored]);

  // Follow the OS preference live while `system` is selected.
  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    const query = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () =>
      setSystemScheme(query.matches ? "light" : "dark");
    onChange();
    if (typeof query.addEventListener === "function") {
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    }
    query.addListener(onChange);
    return () => query.removeListener(onChange);
  }, []);

  const scheme = useMemo(
    () => resolveSchemePreference(schemePreference, systemScheme),
    [schemePreference, systemScheme],
  );

  useEffect(() => {
    if (!hydrated) return;
    paint(
      { mode, schemePreference, paletteSelection, customPalette, extras },
      scheme,
    );
  }, [
    hydrated,
    mode,
    schemePreference,
    scheme,
    paletteSelection,
    customPalette,
    extras,
  ]);

  const setMode = useCallback((next: AppearanceMode): boolean => {
    const saved = writeKey(APPEARANCE_STORAGE_KEY, next);
    // Apply in memory even when localStorage is full so the page still
    // repaints; `false` tells the caller the choice will not survive reload.
    setModeState(next);
    return saved;
  }, []);

  const setSchemePreference = useCallback(
    (next: SchemePreference): boolean => {
      const saved = writeKey(APPEARANCE_SCHEME_STORAGE_KEY, next);
      setSchemePreferenceState(next);
      return saved;
    },
    [],
  );

  const setPaletteSelection = useCallback(
    (next: PaletteSelection): boolean => {
      if (next === "custom" && !customPalette) return false;
      const saved = writeKey(PALETTE_STORAGE_KEY, next);
      setPaletteSelectionState(next);
      return saved;
    },
    [customPalette],
  );

  const saveCustomPalette = useCallback(
    (choice: CustomPaletteChoice): boolean => {
      const encoded = encodeCustomPalette(choice);
      const parsed = parseCustomPalette(encoded);
      if (!parsed) return false;
      const previousCustom = readKey(CUSTOM_PALETTE_STORAGE_KEY);
      const savedCustom = writeKey(CUSTOM_PALETTE_STORAGE_KEY, encoded);
      const savedSelection =
        savedCustom && writeKey(PALETTE_STORAGE_KEY, "custom");
      if (!savedCustom || !savedSelection) {
        // Best-effort rollback so a half-written palette never applies later.
        if (savedCustom) {
          writeKey(CUSTOM_PALETTE_STORAGE_KEY, previousCustom);
        }
        return false;
      }
      setCustomPaletteState(parsed);
      setPaletteSelectionState("custom");
      return true;
    },
    [],
  );

  const updateExtras = useCallback(
    (patch: Partial<AppearanceExtras>): boolean => {
      const next = { ...extrasRef.current, ...patch };
      const saved = persistExtras(next);
      extrasRef.current = next;
      setExtrasState(next);
      return saved;
    },
    [],
  );

  const setWallpaper = useCallback(
    (wallpaper: string | null): boolean => updateExtras({ wallpaper }),
    [updateExtras],
  );

  const setAvatarShape = useCallback(
    (shape: AvatarShape): boolean =>
      updateExtras({ avatarShape: parseAvatarShape(shape) }),
    [updateExtras],
  );

  const setEmojiOnlyBackground = useCallback(
    (enabled: boolean): boolean =>
      updateExtras({ emojiOnlyBackground: enabled }),
    [updateExtras],
  );

  // Another tab may change the choice; follow it.
  useEffect(() => {
    const watched = new Set<string | null>([
      null,
      APPEARANCE_STORAGE_KEY,
      APPEARANCE_SCHEME_STORAGE_KEY,
      LEGACY_APPEARANCE_STORAGE_KEY,
      LEGACY_APPEARANCE_SCHEME_STORAGE_KEY,
      PALETTE_STORAGE_KEY,
      CUSTOM_PALETTE_STORAGE_KEY,
      APPEARANCE_EXTRAS_STORAGE_KEY,
    ]);
    const onStorage = (event: StorageEvent) => {
      if (!watched.has(event.key)) return;
      applyStored();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [applyStored]);

  const value = useMemo<AppearanceContextValue>(
    () => ({
      mode,
      scheme,
      schemePreference,
      paletteSelection,
      customPalette,
      extras,
      setMode,
      setSchemePreference,
      setScheme: setSchemePreference,
      setPaletteSelection,
      saveCustomPalette,
      setWallpaper,
      setAvatarShape,
      setEmojiOnlyBackground,
    }),
    [
      mode,
      scheme,
      schemePreference,
      paletteSelection,
      customPalette,
      extras,
      setMode,
      setSchemePreference,
      setPaletteSelection,
      saveCustomPalette,
      setWallpaper,
      setAvatarShape,
      setEmojiOnlyBackground,
    ],
  );

  return (
    <AppearanceContext.Provider value={value}>
      {children}
    </AppearanceContext.Provider>
  );
}
