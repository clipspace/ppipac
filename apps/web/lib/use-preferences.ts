//Co-created by ai DeepSeek V4.1 Flash 1017
"use client";

import { useEffect, useSyncExternalStore } from "react";

import {
  PREFERENCE_DEFAULTS,
  type PreferenceKey,
  type UserPreferences,
} from "@ppipac/contracts";

import { api } from "@/lib/api";
import { mergePreferences } from "@/lib/preferences";

/**
 * Account preferences, cached once per page and shared by every reader.
 *
 * A message list mounts hundreds of rows, so each row must not fetch the map
 * itself. The first `usePreferences()` subscriber triggers one request; the
 * settings panel calls `announcePreferencesChanged()` after a successful save
 * and the cache reloads for everyone. Values start from the documented
 * defaults so a slow or failed request never hides a control the user has.
 */
let current: UserPreferences = PREFERENCE_DEFAULTS;
let loaded = false;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function load(): Promise<void> {
  if (inflight) return inflight;
  inflight = api
    .preferences()
    .then((response) => {
      current = mergePreferences(response);
      loaded = true;
      emit();
    })
    .catch(() => {
      // Unauthenticated or offline: the defaults are the honest fallback.
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function snapshot(): UserPreferences {
  return current;
}

/** Force a reload after the settings panel saves a value. */
export function announcePreferencesChanged(): void {
  loaded = false;
  current = PREFERENCE_DEFAULTS;
  emit();
  void load();
}

/** Drop the cached map on sign-out; the next user loads their own. */
export function resetPreferencesCache(): void {
  loaded = false;
  current = PREFERENCE_DEFAULTS;
  emit();
}

export function usePreferences(): UserPreferences {
  useEffect(() => {
    if (!loaded) void load();
  }, []);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** Read one key with the contract default when the map is incomplete. */
export function preferenceValue<K extends PreferenceKey>(
  values: UserPreferences,
  key: K,
): UserPreferences[K] {
  return (values[key] ?? PREFERENCE_DEFAULTS[key]) as UserPreferences[K];
}
