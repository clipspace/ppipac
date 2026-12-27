/**
 * The preference map shared by the settings index and its sections.
 *
 * Backed by the query cache so the index row and the section that edits the
 * same key cannot disagree: a save updates the cache the index reads. The
 * optimistic write and the rollback are the behaviour the one-screen settings
 * page had, kept here so both screens share it.
 */

import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  type PreferenceKey,
  type PreferencePatch,
  type PreferenceValue,
  type UserPreferences,
} from "@ppipac/contracts";

import { api, isMissingEndpoint } from "./api";
import { noteAutoSaveSetting } from "./auto-save";
import { setGenZMode } from "./gen-z";
import { preferencePatch } from "./preferences";
import { queryClient, queryKeys } from "./query";

export interface SettingsPreferences {
  /** `null` until the first reply; the index prints "—" rather than guess. */
  preferences: UserPreferences | null;
  /** The server has no `/preferences` endpoint; the controls are hidden. */
  unavailable: boolean;
  /** The last save failed; the screen prints the inline warning. */
  failed: boolean;
  savingKeys: readonly PreferenceKey[];
  save: (key: PreferenceKey, value: PreferenceValue) => Promise<void>;
}

export function useSettingsPreferences(): SettingsPreferences {
  const query = useQuery({
    queryKey: queryKeys.preferences,
    queryFn: () => api.getPreferences(),
    staleTime: 5 * 60 * 1000,
  });
  const [failed, setFailed] = useState(false);
  const [savingKeys, setSavingKeys] = useState<PreferenceKey[]>([]);

  const preferences = query.data ?? null;
  const unavailable = query.isError && isMissingEndpoint(query.error);

  const save = useCallback(
    async (key: PreferenceKey, value: PreferenceValue) => {
      const current =
        queryClient.getQueryData<UserPreferences>(queryKeys.preferences);
      if (!current || current[key] === value) return;
      // Gen Z mode lives in the local reactive store (reaction palette and
      // emoji picker) and syncs the same server flag; route it there so both
      // Settings surfaces stay one toggle.
      if (key === "messaging.gen_z_mode") {
        await setGenZMode(value === true);
        queryClient.setQueryData<UserPreferences>(queryKeys.preferences, {
          ...current,
          [key]: value,
        });
        return;
      }
      const previous = current[key];
      const patch: PreferencePatch = preferencePatch(key, value);
      if (key === "media.save_to_device") {
        // A toggle is an explicit retry signal after a denied gallery permission.
        noteAutoSaveSetting(value === true);
      }

      // The switch moves immediately; a failure puts the previous value back.
      queryClient.setQueryData<UserPreferences>(queryKeys.preferences, {
        ...current,
        [key]: value,
      });
      setSavingKeys((keys) => (keys.includes(key) ? keys : [...keys, key]));
      setFailed(false);
      try {
        const next = await api.updatePreferences(patch);
        // PATCH answers with the full merged map; seeding it is authoritative
        // and saves the follow-up GET that an invalidation would issue.
        queryClient.setQueryData<UserPreferences>(queryKeys.preferences, next);
      } catch {
        queryClient.setQueryData<UserPreferences>(
          queryKeys.preferences,
          (live) => {
            if (!live) return live;
            const rolledBack = { ...live };
            rolledBack[key] = previous;
            return rolledBack;
          },
        );
        setFailed(true);
      } finally {
        setSavingKeys((keys) => keys.filter((entry) => entry !== key));
      }
    },
    [],
  );

  return { preferences, unavailable, failed, savingKeys, save };
}
