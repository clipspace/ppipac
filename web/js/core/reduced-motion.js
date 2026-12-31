/**
 * core/reduced-motion.js — one source of truth for reduced motion.
 *
 * Resolution order:
 *   1. <html data-reduced-motion="on|off"> manual override (lab toggle, settings)
 *   2. matchMedia('(prefers-reduced-motion: reduce)')
 *
 * Every animation module calls prefersReducedMotion() at the moment it starts,
 * so toggling the override takes effect immediately without re-binding.
 */
import { emit } from './dom.js';

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
const ATTR = 'data-reduced-motion';

export function systemReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try { return window.matchMedia(REDUCED_MOTION_QUERY).matches; } catch { return false; }
}

export function prefersReducedMotion() {
  if (typeof document === 'undefined') return false;
  const raw = document.documentElement?.getAttribute(ATTR);
  if (raw === 'on' || raw === 'true' || raw === 'reduce') return true;
  if (raw === 'off' || raw === 'false' || raw === 'no-preference') return false;
  return systemReducedMotion();
}

/**
 * Set the manual override. Pass true/false, or 'system'/null to follow the OS.
 * Returns the resulting reduced-motion state.
 */
export function setReducedMotion(value) {
  if (typeof document === 'undefined') return false;
  const root = document.documentElement;
  if (value === 'system' || value == null) root.removeAttribute(ATTR);
  else root.setAttribute(ATTR, value === true || value === 'on' || value === 'reduce' ? 'on' : 'off');
  const reduced = prefersReducedMotion();
  emit(root, 'orbit:reduced-motion', { reduced });
  return reduced;
}

/** Subscribe to OS + manual changes. Returns an unsubscribe function. */
export function onReducedMotionChange(callback) {
  if (typeof document === 'undefined' || typeof callback !== 'function') return () => {};
  let mq = null;
  try { mq = window.matchMedia(REDUCED_MOTION_QUERY); } catch { mq = null; }
  const handler = () => callback(prefersReducedMotion());
  if (mq?.addEventListener) mq.addEventListener('change', handler);
  else if (mq?.addListener) mq.addListener(handler);
  let observer = null;
  const root = document.documentElement;
  if (typeof MutationObserver !== 'undefined') {
    observer = new MutationObserver(handler);
    observer.observe(root, { attributes: true, attributeFilter: [ATTR] });
  }
  return () => {
    if (mq?.removeEventListener) mq.removeEventListener('change', handler);
    else if (mq?.removeListener) mq.removeListener(handler);
    observer?.disconnect();
  };
}

/** Duration capped to <=120ms under reduced motion (for fades). */
export function motionDuration(ms) {
  return prefersReducedMotion() ? Math.min(120, ms) : ms;
}
