"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  fromDateTimeLocalValue,
  SCHEDULE_PRESETS,
  toDateTimeLocalValue,
} from "@/lib/scheduling";

interface ScheduleMenuProps {
  open: boolean;
  onClose: () => void;
  /** Called with the chosen local time; the panel closes afterwards. */
  onPick: (at: Date) => void | Promise<void>;
  label?: string;
  align?: "left" | "right";
  disabled?: boolean;
}

/**
 * Presets plus a custom picker shared by snooze, send later, and reminders.
 * Rendered as an overlaying panel; the caller owns the trigger button.
 */
export function ScheduleMenu({
  open,
  onClose,
  onPick,
  label = "Choose a time",
  align = "right",
  disabled = false,
}: ScheduleMenuProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [custom, setCustom] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    const onPointerDown = (event: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [open, onClose]);

  if (!open) return null;
  const now = new Date();

  function choose(date: Date | null) {
    if (!date) {
      setError("Pick a date and time.");
      return;
    }
    if (date.getTime() <= now.getTime()) {
      setError("Choose a time in the future.");
      return;
    }
    setError(null);
    void onPick(date);
    onClose();
  }

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label={label}
      className={`absolute top-full z-40 mt-1 w-64 border border-edge bg-paper-raised p-2 shadow-none ${
        align === "left" ? "left-0" : "right-0"
      }`}
    >
      <p className="px-2 pt-1 pb-1.5 text-2xs font-semibold tracking-wide text-moss uppercase">
        {label}
      </p>
      <div className="grid gap-0.5">
        {SCHEDULE_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            disabled={disabled}
            onClick={() => choose(preset.resolve(now))}
            className="flex min-h-9 w-full items-center justify-between gap-2 px-2 text-left text-xs text-ink hover:bg-paper-sunk disabled:opacity-50 max-md:min-h-11"
          >
            <span>{preset.label}</span>
          </button>
        ))}
      </div>
      <div className="mt-2 border-t border-rule pt-2">
        <label className="block px-2 text-2xs text-moss" htmlFor="schedule-custom">
          Custom time
        </label>
        <div className="mt-1 flex items-center gap-1.5 px-2">
          <input
            id="schedule-custom"
            type="datetime-local"
            value={custom}
            min={toDateTimeLocalValue(new Date(now.getTime() + 60_000))}
            onChange={(event) => {
              setCustom(event.target.value);
              setError(null);
            }}
            className="min-w-0 flex-1 rounded-control border border-rule bg-paper px-1.5 py-1 text-2xs text-ink focus-visible:border-signal focus-visible:outline-none"
          />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={disabled || !custom}
            onClick={() => choose(fromDateTimeLocalValue(custom))}
          >
            Set
          </Button>
        </div>
      </div>
      {error ? (
        <p role="alert" className="px-2 pt-1.5 text-2xs text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
