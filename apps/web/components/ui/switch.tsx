"use client";

interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  labelledBy?: string;
  describedBy?: string;
  ariaLabel?: string;
}

/** YORD switch used by settings rows. */
export function Switch({
  checked,
  onCheckedChange,
  disabled = false,
  labelledBy,
  describedBy,
  ariaLabel,
}: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabel ? undefined : labelledBy}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={[
        "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors",
        "after:absolute after:-inset-x-1.5 after:-inset-y-2 after:content-['']",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper",
        "disabled:cursor-not-allowed disabled:opacity-45",
        checked ? "border-signal bg-signal" : "border-edge bg-wash",
      ].join(" ")}
    >
      <span
        aria-hidden="true"
        className={[
          "inline-block h-5 w-5 rounded-full shadow-sm transition-transform",
          checked
            ? "translate-x-[23px] bg-paper"
            : "translate-x-[3px] bg-ink",
        ].join(" ")}
      />
    </button>
  );
}
