import { useCallback } from "react";

import { setDevicePref, useDevicePrefs } from "./local-prefs";

/**
 * One persisted sound choice for reels. Sound is on until the person mutes
 * it, and the explicit choice survives closing the viewer or switching
 * accounts.
 */
export function useFeedSound(): { muted: boolean; toggleMuted: () => void } {
  const muted = useDevicePrefs().experimentalFeedMuted === true;
  const toggleMuted = useCallback(() => {
    void setDevicePref("experimentalFeedMuted", !muted);
  }, [muted]);
  return { muted, toggleMuted };
}
