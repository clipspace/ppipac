"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { inputClass } from "@/components/ui/field";
import { ClockIcon } from "@/components/ui/icons";
import {
  formatDueTime,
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

const PRESET_ROW =
  "yord-row min-h-12 w-full gap-3 border-b border-rule px-2 text-left transition-colors last:border-b-0 hover:bg-paper-sunk active:opacity-70 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

function useIsMobile(): boolean {
  const [mobile, setMobile] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const media = window.matchMedia("(max-width: 639px)");
    const update = () => setMobile(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  return mobile;
}

/**
 * Presets plus a custom picker shared by snooze, send later, and reminders.
 * Mobile opens it as a bottom sheet; desktop anchors a menu panel to the
 * caller's trigger (the caller owns the trigger button).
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
  const isMobile = useIsMobile();

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (isMobile) return;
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
  }, [open, isMobile, onClose]);

  if (!open) return null;
  const now = new Date();
  const minimum = new Date(now.getTime() + 60_000);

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

  const presets = (
    <div className="-mx-2">
      {SCHEDULE_PRESETS.map((preset) => {
        const at = preset.resolve(now);
        return (
          <button
            key={preset.id}
            type="button"
            disabled={disabled}
            onClick={() => choose(at)}
            className={PRESET_ROW}
          >
            <span className="flex min-w-0 flex-1 items-center gap-3">
              <ClockIcon className="h-[18px] w-[18px] shrink-0 text-moss" />
              <span className="truncate text-[15px] leading-[21.75px] text-ink">
                {preset.label}
              </span>
            </span>
            <span className="shrink-0 text-[11px] leading-[15.4px] text-moss tabular-nums">
              {formatDueTime(at)}
            </span>
          </button>
        );
      })}
    </div>
  );

  const customTime = (
    <div>
      <label className="block yord-label" htmlFor="schedule-custom">
        Custom time
      </label>
      <div className="mt-2 flex items-center gap-2">
        <input
          id="schedule-custom"
          type="datetime-local"
          value={custom}
          min={toDateTimeLocalValue(minimum)}
          onChange={(event) => {
            setCustom(event.target.value);
            setError(null);
          }}
          className={`${inputClass} min-w-0 flex-1 tabular-nums`}
        />
        <Button
          type="button"
          size="md"
          variant="secondary"
          disabled={disabled || !custom}
          onClick={() => choose(fromDateTimeLocalValue(custom))}
        >
          Set
        </Button>
      </div>
    </div>
  );

  const errorNotice = error ? (
    <p role="alert" className="yord-notice yord-notice-danger">
      {error}
    </p>
  ) : null;

  const timezoneNote = (
    <p className="yord-micro">Times use this device&apos;s timezone.</p>
  );

  if (isMobile) {
    return (
      <Modal open={open} onClose={onClose} title={label}>
        <div className="space-y-4 pb-[calc(0.5rem+var(--safe-bottom))]">
          {presets}
          <div className="h-px w-full bg-rule" />
          {customTime}
          {errorNotice}
          {timezoneNote}
        </div>
      </Modal>
    );
  }

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label={label}
      className={`absolute top-full z-[70] mt-1.5 w-[19rem] max-w-[calc(100vw-1rem)] rounded-[var(--radius-card)] border border-edge bg-paper-raised p-2 shadow-none ${
        align === "left" ? "left-0" : "right-0"
      }`}
    >
      <p className="px-2 pt-1 pb-1 text-[13px] leading-[18px] font-medium text-moss">
        {label}
      </p>
      {presets}
      <div className="-mx-2 my-2 h-px bg-rule" />
      <div className="space-y-2 px-2">
        {customTime}
        {errorNotice}
        {timezoneNote}
      </div>
    </div>
  );
}
