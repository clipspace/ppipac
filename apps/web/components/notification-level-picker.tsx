"use client";

import type { Chat, NotificationLevel } from "@ppipac/contracts";

import { CheckIcon, BellIcon, BellOffIcon } from "@/components/ui/icons";
import {
  NOTIFICATION_LEVELS,
  effectiveNotificationLevel,
  notificationLevelHintKey,
  notificationLevelLabelKey,
} from "@/lib/notification-level";
import { useI18n } from "@/lib/i18n";

interface NotificationLevelPickerProps {
  chat: Chat;
  busy?: boolean;
  disabled?: boolean;
  compact?: boolean;
  onSelect: (level: NotificationLevel) => void;
}

export function NotificationLevelPicker({
  chat,
  busy = false,
  disabled = false,
  compact = false,
  onSelect,
}: NotificationLevelPickerProps) {
  const { t } = useI18n();
  const selected = effectiveNotificationLevel(chat, Date.now());
  const isDisabled = busy || disabled;

  return (
    <div
      role="radiogroup"
      aria-label={t("notifications.title")}
      className={compact ? "space-y-0.5" : "mt-2 space-y-1.5"}
    >
      {NOTIFICATION_LEVELS.map((option) => {
        const active = option === selected;
        const label = t(notificationLevelLabelKey(option));
        const hint = t(notificationLevelHintKey(option));
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={isDisabled}
            onClick={() => onSelect(option)}
            className={
              compact
                ? `m3-state flex min-h-12 w-full items-center gap-3 rounded-xs px-3 text-left text-body-large disabled:opacity-38 ${
                    active
                      ? "bg-secondary-container text-on-secondary-container"
                      : "text-on-surface"
                  }`
                : `m3-state flex w-full items-start gap-3 rounded-md border px-4 py-3 text-left transition-colors disabled:opacity-38 ${
                    active
                      ? "border-transparent bg-secondary-container text-on-secondary-container"
                      : "border-outline-variant bg-surface text-on-surface"
                  }`
            }
          >
            <span
              className={`mt-0.5 grid shrink-0 place-items-center ${
                compact ? "h-5 w-5" : "h-8 w-8 rounded-full border border-current"
              } ${active ? (compact ? "text-primary" : "text-on-secondary-container") : "text-on-surface-variant"}`}
              aria-hidden="true"
            >
              {option === "none" ? (
                <BellOffIcon className="h-4 w-4" />
              ) : (
                <BellIcon className="h-4 w-4" />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-title-small text-current">{label}</span>
              {!compact ? (
                <span className="mt-0.5 block text-body-small text-current">
                  {hint}
                </span>
              ) : null}
            </span>
            {active ? (
              <CheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-current" />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
