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
                ? `flex min-h-9 w-full items-center gap-2 px-2.5 text-left text-xs hover:bg-paper-sunk disabled:opacity-50 ${
                    active ? "font-semibold text-ink" : "text-moss"
                  }`
                : `flex w-full items-start gap-2.5 rounded-control border px-3 py-2 text-left transition-colors disabled:opacity-50 ${
                    active
                      ? "border-signal bg-paper-raised"
                      : "border-rule bg-paper hover:border-edge"
                  }`
            }
          >
            <span
              className={`mt-0.5 grid shrink-0 place-items-center ${
                compact ? "h-5 w-5" : "h-7 w-7 rounded-full border border-rule"
              } ${active ? "text-signal" : "text-moss"}`}
              aria-hidden="true"
            >
              {option === "none" ? (
                <BellOffIcon className="h-3.5 w-3.5" />
              ) : (
                <BellIcon className="h-3.5 w-3.5" />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-medium text-ink">{label}</span>
              {!compact ? (
                <span className="mt-0.5 block text-2xs leading-5 text-moss">
                  {hint}
                </span>
              ) : null}
            </span>
            {active ? (
              <CheckIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-signal" />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
