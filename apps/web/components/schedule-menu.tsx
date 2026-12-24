"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { M3_MOTION } from "@/lib/m3";
import { usePresence } from "@/lib/use-presence";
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
  const presence = usePresence(open, M3_MOTION.duration.short2);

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

  if (!presence.mounted) return null;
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
      className={`m3-menu absolute top-full z-40 mt-1 w-64 p-2 ${
        align === "left" ? "left-0" : "right-0"
      } ${presence.leaving ? "m3-leaving" : ""}`}
      style={
        {
          "--m3-menu-origin": align === "left" ? "top left" : "top right",
        } as React.CSSProperties
      }
    >
      <p className="px-3 pt-1 pb-2 text-label-medium text-on-surface-variant uppercase">
        {label}
      </p>
      <div className="grid gap-0.5">
        {SCHEDULE_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            disabled={disabled}
            onClick={() => choose(preset.resolve(now))}
            className="m3-state flex min-h-12 w-full items-center justify-between gap-3 rounded-xs px-3 text-left text-body-large text-on-surface disabled:opacity-38"
          >
            <span>{preset.label}</span>
          </button>
        ))}
      </div>
      <div className="mt-2 border-t border-outline-variant pt-2">
        <label className="block px-3 text-label-medium text-on-surface-variant" htmlFor="schedule-custom">
          Custom time
        </label>
        <div className="mt-1 flex items-center gap-1.5 px-3">
          <input
            id="schedule-custom"
            type="datetime-local"
            value={custom}
            min={toDateTimeLocalValue(new Date(now.getTime() + 60_000))}
            onChange={(event) => {
              setCustom(event.target.value);
              setError(null);
            }}
            className="min-w-0 flex-1 rounded-xs border border-outline bg-surface px-2 py-2 text-body-small text-on-surface focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset focus-visible:outline-none"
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
        <p role="alert" className="px-3 pt-2 text-body-small text-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
