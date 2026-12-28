import { useCallback } from "react";

import { setDevicePref, useDevicePrefs } from "./local-prefs";

/**
 * One persisted sound choice for reels and stories. Sound is on until the
 * person mutes it; both feed screens render only after the device preferences
 * are loaded, so a player never starts loud and is then silenced.
 */
export function useFeedSound(): { muted: boolean; toggleMuted: () => void } {
  const muted = useDevicePrefs().experimentalFeedMuted === true;
  const toggleMuted = useCallback(() => {
    void setDevicePref("experimentalFeedMuted", !muted);
  }, [muted]);
  return { muted, toggleMuted };
}
