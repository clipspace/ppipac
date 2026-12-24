"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import {
  DEFAULT_SCHEME_PREFERENCE,
  LEGACY_APPEARANCE_STORAGE_KEYS,
  M3_MOTION,
  applySchemeToDocument,
  cleanupLegacyAppearanceStorage,
  detectSystemDark,
  parseSchemePreference,
  readSchemePreference,
  resolveScheme,
  writeSchemePreference,
  type ResolvedScheme,
  type SchemePreference,
} from "@/lib/m3";

interface M3ThemeValue {
  appearanceScheme: SchemePreference;
  resolvedScheme: ResolvedScheme;
  setAppearanceScheme: (next: SchemePreference) => void;
}

const M3ThemeContext = createContext<M3ThemeValue | null>(null);

export function useM3Theme(): M3ThemeValue {
  const value = useContext(M3ThemeContext);
  if (!value) {
    throw new Error("useM3Theme must be used inside M3ThemeProvider");
  }
  return value;
}

const RIPPLE_SELECTOR =
  'button, .m3-state, [role="button"], [role="menuitem"], [role="option"], [role="radio"], [role="tab"], [data-m3-ripple]';

function prefersReducedMotion(): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  } catch {
    return false;
  }
}

function spawnRipple(target: Element, clientX: number, clientY: number) {
  if (prefersReducedMotion()) return;
  const rect = target.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;
  const host = target as HTMLElement;
  host.classList.add("m3-ripple-host");
  const localX = Math.max(0, Math.min(rect.width, clientX - rect.left));
  const localY = Math.max(0, Math.min(rect.height, clientY - rect.top));
  const radius = Math.hypot(
    Math.max(localX, rect.width - localX),
    Math.max(localY, rect.height - localY),
  );
  const ripple = document.createElement("span");
  ripple.className = "m3-ripple";
  ripple.setAttribute("aria-hidden", "true");
  ripple.style.width = `${radius * 2}px`;
  ripple.style.height = `${radius * 2}px`;
  ripple.style.left = `${localX - radius}px`;
  ripple.style.top = `${localY - radius}px`;
  host.appendChild(ripple);

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    ripple.classList.add("m3-ripple--release");
    window.setTimeout(() => {
      ripple.remove();
    }, M3_MOTION.duration.medium2);
    document.removeEventListener("pointerup", release, true);
    document.removeEventListener("pointercancel", release, true);
  };
  document.addEventListener("pointerup", release, true);
  document.addEventListener("pointercancel", release, true);
  window.setTimeout(release, M3_MOTION.duration.long4);
}

/**
 * Slim theme provider: the only appearance state is System / Light / Dark.
 * Persists `ppipac.m3.scheme`, applies `<html data-m3-scheme>` live, follows OS
 * scheme changes when System is active, and installs the shared M3 ripple.
 */
export function M3ThemeProvider({ children }: { children: ReactNode }) {
  const [appearanceScheme, setSchemeState] =
    useState<SchemePreference>(DEFAULT_SCHEME_PREFERENCE);
  const [systemDark, setSystemDark] = useState<boolean | null>(null);
  const [ready, setReady] = useState(false);
  const resolvedScheme = resolveScheme(appearanceScheme, systemDark);

  useEffect(() => {
    cleanupLegacyAppearanceStorage();
    const stored = readSchemePreference();
    setSchemeState(stored);

    const media =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;
    const read = () => {
      setSystemDark(detectSystemDark());
    };
    read();
    if (media) {
      if (typeof media.addEventListener === "function") {
        media.addEventListener("change", read);
      } else if (typeof media.addListener === "function") {
        media.addListener(read);
      }
    }

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 && event.pointerType === "mouse") return;
      const start =
        event.target instanceof Element
          ? event.target.closest(RIPPLE_SELECTOR)
          : null;
      if (!start) return;
      if (start.matches(":disabled, [aria-disabled='true'], input, textarea, select")) {
        return;
      }
      spawnRipple(start, event.clientX, event.clientY);
    };
    document.addEventListener("pointerdown", onPointerDown, { passive: true });
    setReady(true);

    return () => {
      if (media) {
        if (typeof media.removeEventListener === "function") {
          media.removeEventListener("change", read);
        } else if (typeof media.removeListener === "function") {
          media.removeListener(read);
        }
      }
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, []);

  useEffect(() => {
    if (!ready || typeof document === "undefined") return;
    applySchemeToDocument(document, resolvedScheme);
  }, [ready, resolvedScheme]);

  const setAppearanceScheme = useCallback((next: SchemePreference) => {
    const clean = parseSchemePreference(next);
    setSchemeState(clean);
    writeSchemePreference(clean);
    if (typeof document !== "undefined") {
      applySchemeToDocument(document, resolveScheme(clean, detectSystemDark()));
    }
  }, []);

  const value = useMemo<M3ThemeValue>(
    () => ({ appearanceScheme, resolvedScheme, setAppearanceScheme }),
    [appearanceScheme, resolvedScheme, setAppearanceScheme],
  );

  return <M3ThemeContext.Provider value={value}>{children}</M3ThemeContext.Provider>;
}

export { LEGACY_APPEARANCE_STORAGE_KEYS };
