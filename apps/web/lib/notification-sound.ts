//Co-created by ai DeepSeek V4.1 Flash 1017

import type {
  Chat,
  ChatKind,
  Message,
  UserPreferences,
} from "@ppipac/contracts";

import {
  shouldNotifyInApp,
  type SelfMentionIdentity,
} from "@/lib/notification-level";
import type { Poll } from "@/lib/beta";
import { shouldShowInAppNotification } from "@/lib/preferences";

/**
 * The in-app notification sound.
 *
 * `shouldPlayNotificationSound` is the whole decision, kept pure so the rules
 * are testable: an incoming message in a conversation the reader is not
 * looking at, in an unmuted chat, allowed by `notifications.mode`, with
 * `notifications.sound` on. Everything else stays quiet — including your own
 * outgoing messages.
 *
 * `playNotificationSound` is a thin, failure-tolerant wrapper around a lazily
 * created `HTMLAudioElement`. Browsers block audio until a gesture, so
 * `primeNotificationSound` unlocks the element on the first pointer or key
 * press and every later failure is swallowed.
 */

export const NOTIFICATION_SOUND_URL = "/sounds/blub.mp3";

/** At most one blip per this window, so a sync burst does not machine-gun. */
const MIN_GAP_MS = 1200;

export interface NotificationSoundChat {
  kind?: ChatKind | null;
  notification_level?: Chat["notification_level"];
  muted?: boolean;
  muted_until?: string | null;
  snoozed_until?: string | null;
}

export interface NotificationSoundInput {
  preferences: UserPreferences;
  /** The conversation on screen, if any. */
  activeChatId: string | null;
  message: {
    chat_id: string;
    direction: "incoming" | "outgoing";
    text?: string | null;
    mentions?: Message["mentions"];
    raw_metadata?: Message["raw_metadata"];
    poll?: Poll | null;
  };
  /** The chat row, when the list has it; without it the target is unknown. */
  chat: NotificationSoundChat | null;
  username: string | null;
  identity?: SelfMentionIdentity | null;
  now?: number;
}

export function shouldPlayNotificationSound(
  input: NotificationSoundInput,
): boolean {
  const { preferences, activeChatId, message, chat, username, now = Date.now() } = input;

  if (message.direction !== "incoming") return false;
  if (message.chat_id === activeChatId) return false;
  if (!chat) return false;
  if (preferences["notifications.sound"] !== true) return false;

  const identity = {
    ...(input.identity ?? {}),
    username: input.identity?.username ?? username,
  };
  if (!shouldNotifyInApp(chat, message, identity, now)) return false;
  return shouldShowInAppNotification(preferences, message, {
    username,
    identity,
    chat,
  });
}

/** True when enough time has passed since the previous blip. */
export function soundIsDue(lastPlayedAt: number, now: number): boolean {
  if (lastPlayedAt === 0) return true;
  return now - lastPlayedAt >= MIN_GAP_MS;
}

let audio: HTMLAudioElement | null = null;
let unlocked = false;
let lastPlayedAt = 0;

function element(): HTMLAudioElement | null {
  if (typeof window === "undefined") return null;
  if (audio) return audio;
  try {
    audio = new Audio(NOTIFICATION_SOUND_URL);
    audio.preload = "auto";
    // Short, quiet, never looping. A notification may interrupt nothing else.
    audio.loop = false;
    audio.volume = 0.6;
  } catch {
    audio = null;
  }
  return audio;
}

/**
 * Plays the blip if the element is ready. Returns true when playback started.
 * Never throws and never loops.
 */
export function playNotificationSound(): boolean {
  const player = element();
  if (!player) return false;
  const now = Date.now();
  if (!soundIsDue(lastPlayedAt, now)) return false;
  lastPlayedAt = now;
  try {
    player.currentTime = 0;
    void player.play().catch(() => {
      // Autoplay policy, a missing file, or a muted device: stay silent.
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Unlocks playback with a silent play during a user gesture. Safe to call many
 * times; it only runs once per page.
 */
export function primeNotificationSound(): void {
  if (unlocked) return;
  const player = element();
  if (!player) return;
  try {
    const previous = player.volume;
    player.volume = 0;
    const attempt = player.play();
    if (attempt && typeof attempt.then === "function") {
      void attempt
        .then(() => {
          player.pause();
          player.currentTime = 0;
          player.volume = previous;
          unlocked = true;
        })
        .catch(() => {
          player.volume = previous;
        });
    } else {
      player.pause();
      player.currentTime = 0;
      player.volume = previous;
      unlocked = true;
    }
  } catch {
    // Blocked; the next gesture tries again.
  }
}
