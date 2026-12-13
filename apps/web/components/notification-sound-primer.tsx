"use client";
//Co-created by ai DeepSeek V4.1 Flash 1017

import { useEffect } from "react";

import { primeNotificationSound } from "@/lib/notification-sound";

/**
 * Browsers refuse audio before a gesture. One passive listener on the first
 * pointer or key press unlocks the notification blip; after that it is silent
 * unless a real notification plays. No polling, no prompt, no throw.
 */
export function NotificationSoundPrimer() {
  useEffect(() => {
    const unlock = () => {
      primeNotificationSound();
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  return null;
}
