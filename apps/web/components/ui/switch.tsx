"use client";

interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  labelledBy?: string;
  describedBy?: string;
  ariaLabel?: string;
}

/** M3 switch used by settings rows. */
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
        "relative inline-flex h-8 w-[52px] shrink-0 items-center rounded-full border-2 transition-colors",
        "after:absolute after:-inset-2 after:content-['']",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface",
        "disabled:cursor-not-allowed disabled:opacity-38",
        checked
          ? "border-primary bg-primary"
          : "border-outline bg-surface-container-highest",
      ].join(" ")}
    >
      <span
        aria-hidden="true"
        className={[
          "pointer-events-none absolute top-1/2 -translate-y-1/2 rounded-full",
          "transition-[left,width,height,background-color] duration-[var(--md-sys-motion-duration-short4)] ease-[var(--md-sys-motion-easing-emphasized)]",
          checked
            ? "left-[1.25rem] h-7 w-7 bg-on-primary"
            : "left-0.5 h-6 w-6 bg-outline",
        ].join(" ")}
      />
    </button>
  );
}
