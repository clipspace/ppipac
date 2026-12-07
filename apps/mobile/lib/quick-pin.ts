/**
 * Pure rules for the device-local quick PIN, kept out of the Expo imports so
 * they can be unit tested.
 */

export const MAX_PIN_ATTEMPTS = 5;

/** 6 to 12 digits: long enough to slow guessing, short enough for a keypad. */
export const QUICK_PIN_PATTERN = /^\d{6,12}$/;

export function quickPinProblem(pin: string, confirm?: string): string | null {
  if (!QUICK_PIN_PATTERN.test(pin)) return "Use 6 to 12 digits.";
  if (confirm !== undefined && confirm !== pin) return "The two PINs do not match.";
  return null;
}

export interface PinAttempt {
  failed: number;
  remaining: number;
  wiped: boolean;
}

/** Count a wrong try; the fifth one removes the saved key. */
export function recordWrongQuickPin(failed: number): PinAttempt {
  const next = Math.max(0, failed) + 1;
  if (next >= MAX_PIN_ATTEMPTS) {
    return { failed: 0, remaining: 0, wiped: true };
  }
  return { failed: next, remaining: MAX_PIN_ATTEMPTS - next, wiped: false };
}

export function quickPinAttemptsLeft(failed: number): number {
  return Math.max(0, MAX_PIN_ATTEMPTS - Math.max(0, failed));
}
