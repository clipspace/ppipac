"use client";
//Co-created by ai DeepSeek V4.1 Flash 1017

import { useEffect, useState, type KeyboardEvent } from "react";

import { useI18n } from "@/lib/i18n";
import {
  AUTO_LOCK_MAX_MINUTES,
  AUTO_LOCK_MIN_MINUTES,
  AUTO_LOCK_STEP_MINUTES,
} from "@/lib/preferences";

export interface AutoLockPickerProps {
  value: number;
  disabled?: boolean;
  labelledBy: string;
  describedBy?: string;
  onCommit: (next: number) => void;
}

/**
 * Mobile-parity auto-lock stepper: −/+ around a numeric field, committing on
 * blur/Enter and clamping to the contract range. Drop-in for the old inline
 * number input in the preferences panel.
 */
export function AutoLockPicker({
  value,
  disabled = false,
  labelledBy,
  describedBy,
  onCommit,
}: AutoLockPickerProps) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(String(value));
  const label = t("prefs.system.auto_lock_minutes");

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  function commit(raw: string) {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.min(
      AUTO_LOCK_MAX_MINUTES,
      Math.max(AUTO_LOCK_MIN_MINUTES, parsed),
    );
    setDraft(String(clamped));
    if (clamped !== value) onCommit(clamped);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      commit(draft);
      event.currentTarget.blur();
    }
  }

  return (
    <div
      className={[
        "flex shrink-0 items-center gap-1",
        disabled ? "opacity-45" : "",
      ].join(" ")}
    >
      <button
        type="button"
        aria-label={`${label} −`}
        disabled={disabled}
        onClick={() => commit(String(value - AUTO_LOCK_STEP_MINUTES))}
        className="grid h-11 w-11 place-items-center rounded-control border border-edge text-ui text-ink transition-colors hover:bg-paper-sunk active:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:cursor-not-allowed"
      >
        −
      </button>
      <input
        type="number"
        inputMode="numeric"
        min={AUTO_LOCK_MIN_MINUTES}
        max={AUTO_LOCK_MAX_MINUTES}
        step={AUTO_LOCK_STEP_MINUTES}
        value={draft}
        disabled={disabled}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => commit(draft)}
        onKeyDown={handleKeyDown}
        className="yord-input h-11 w-16 min-h-11 px-2 text-center tabular-nums"
      />
      <button
        type="button"
        aria-label={`${label} +`}
        disabled={disabled}
        onClick={() => commit(String(value + AUTO_LOCK_STEP_MINUTES))}
        className="grid h-11 w-11 place-items-center rounded-control border border-edge text-ui text-ink transition-colors hover:bg-paper-sunk active:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:cursor-not-allowed"
      >
        +
      </button>
    </div>
  );
}
