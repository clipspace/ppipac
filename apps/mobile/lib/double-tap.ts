//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * Pure double-tap detector for the mobile chat, kept out of the React Native
 * imports so it can be unit tested.
 *
 * It backs the WhatsApp-style quick reaction: two taps on a message in quick
 * succession toggle the ❤️ reaction. A single tap does nothing, so the bubble
 * stays free for the normal tap-and-hold menu.
 */

export const DOUBLE_TAP_MS = 300;

/**
 * Two completed taps count as a double tap when they are at most `windowMs`
 * apart (inclusive, so exactly 300 ms still fires). Call `register` from the
 * pressable's `onPress` (not on touch-down), so scrolling away or a cancelled
 * press never arms the detector; `reset` drops an armed tap on long press,
 * horizontal pan or any other cancellation. A double tap closes the sequence,
 * so a third tap starts over and needs a fourth one to fire again.
 */
export function createDoubleTapDetector(windowMs = DOUBLE_TAP_MS): {
  register(now: number): boolean;
  reset(): void;
} {
  let previous: number | null = null;

  return {
    register(now: number): boolean {
      if (previous === null) {
        previous = now;
        return false;
      }

      const gap = now - previous;
      if (gap < 0) {
        // Out-of-order or jittery clock: ignore it without moving the anchor
        // backwards, so the next tap is still measured against the tap we
        // already saw.
        return false;
      }

      if (gap <= windowMs) {
        previous = null;
        return true;
      }

      previous = now;
      return false;
    },

    reset(): void {
      previous = null;
    },
  };
}
