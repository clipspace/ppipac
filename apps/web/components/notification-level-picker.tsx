"use client";

import type { Chat, NotificationLevel } from "@ppipac/contracts";

import {
  BellIcon,
  BellOffIcon,
  BridgeIcon,
  CheckIcon,
} from "@/components/ui/icons";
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

/** Matches the mobile sheet: bell / chat / bell-off per level. */
function levelIcon(level: NotificationLevel) {
  if (level === "none") return BellOffIcon;
  if (level === "mentions") return BridgeIcon;
  return BellIcon;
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
      aria-busy={busy || undefined}
      className={
        compact
          ? "flex flex-col gap-0.5"
          : "yord-row-list mt-3 flex flex-col"
      }
    >
      {NOTIFICATION_LEVELS.map((option) => {
        const active = option === selected;
        const label = t(notificationLevelLabelKey(option));
        const hint = t(notificationLevelHintKey(option));
        const Icon = levelIcon(option);
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={`${label}. ${hint}`}
            disabled={isDisabled}
            onClick={() => onSelect(option)}
            className={[
              "relative flex w-full items-center text-left transition-[background-color,opacity]",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper",
              "disabled:cursor-not-allowed disabled:opacity-45 disabled:active:opacity-45",
              compact
                ? "min-h-11 gap-2.5 rounded-xl px-2 py-1.5 hover:bg-paper-sunk active:bg-paper-sunk"
                : "min-h-16 gap-3 px-1 py-2.5 active:opacity-70",
            ].join(" ")}
          >
            <span
              aria-hidden="true"
              className={[
                "grid shrink-0 place-items-center rounded-full border bg-paper-sunk transition-colors",
                compact ? "h-8 w-8" : "h-[38px] w-[38px]",
                active
                  ? "border-signal text-signal"
                  : "border-transparent text-moss",
              ].join(" ")}
            >
              <Icon className={compact ? "h-4 w-4" : "h-[19px] w-[19px]"} />
            </span>
            <span className="min-w-0 flex-1">
              <span
                className={[
                  "block truncate text-[0.9375rem] leading-snug text-ink",
                  active ? "font-semibold" : "font-medium",
                ].join(" ")}
              >
                {label}
              </span>
              <span
                className={[
                  "mt-0.5 block text-moss",
                  compact
                    ? "text-micro leading-[0.95rem]"
                    : "text-meta leading-[1.125rem]",
                ].join(" ")}
              >
                {hint}
              </span>
            </span>
            {active ? (
              <CheckIcon
                aria-hidden="true"
                className={[
                  "shrink-0 text-signal",
                  compact ? "h-4 w-4" : "h-[18px] w-[18px]",
                ].join(" ")}
              />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
