//Co-created by ai DeepSeek V4.1 Flash 1017

import { useQuery } from "@tanstack/react-query";

import { PREFERENCE_DEFAULTS, type UserPreferences } from "@ppipac/contracts";

import { api } from "./api";
import { mergePreferences } from "./preferences";
import { queryKeys } from "./query";

/**
 * Read the preference map outside the settings screen.
 *
 * The settings screen owns editing and invalidates `queryKeys.preferences`
 * after a save, so a gate such as `messaging.send_voice_notes` reacts without
 * a relaunch. While the first request is in flight the documented defaults are
 * used, which keeps controls visible on a slow network.
 */
export function usePreferences(): UserPreferences {
  const query = useQuery({
    queryKey: queryKeys.preferences,
    queryFn: () => api.getPreferences(),
    select: mergePreferences,
    staleTime: 5 * 60 * 1000,
  });
  return query.data ?? PREFERENCE_DEFAULTS;
}
