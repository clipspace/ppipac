/**
 * core/haptic.js — optional haptics wrapper.
 *
 * Uses navigator.vibrate only when available and enabled; never required.
 * Minimum 80ms between ticks, per the Soft Signal motion spec.
 *
 *   light   (8ms)   tab/pill, reel snap, like, zoom snap, selection tick
 *   medium  (14ms)  long-press tray, sheet detent, swipe-reply arm, drag lift
 *   confirm (20ms)  send, follow, pick, upload complete
 */

export const HAPTIC_PATTERNS = Object.freeze({ light: 8, medium: 14, confirm: 20 });
let lastTick = 0;
let enabled = true;

export function setHapticsEnabled(value) {
  enabled = !!value;
  if (typeof document !== 'undefined') {
    document.documentElement.toggleAttribute('data-haptics-off', !enabled);
  }
  return enabled;
}

export function isHapticsEnabled() {
  if (typeof document !== 'undefined' && document.documentElement.hasAttribute('data-haptics-off')) {
    return false;
  }
  return enabled;
}

/**
 * Trigger a haptic tick. kind: 'light' | 'medium' | 'confirm'.
 * Returns true when a vibration call was actually made.
 */
export function haptic(kind = 'light') {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return false;
  if (!isHapticsEnabled()) return false;
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (now - lastTick < 80) return false;
  lastTick = now;
  const pattern = HAPTIC_PATTERNS[kind] ?? HAPTIC_PATTERNS.light;
  try {
    navigator.vibrate(pattern);
    if (typeof document !== 'undefined') {
      document.dispatchEvent(new CustomEvent('orbit:haptic', {
        detail: { kind, pattern },
        bubbles: true,
      }));
    }
    return true;
  } catch {
    return false;
  }
}
