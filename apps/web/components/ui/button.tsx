import type { ButtonHTMLAttributes } from "react";

type Variant = "primary" | "secondary" | "quiet" | "danger" | "signal";
type Size = "sm" | "md";

const VARIANTS: Record<Variant, string> = {
  primary:
    "border-ink bg-ink text-paper hover:border-signal hover:bg-signal active:bg-signal disabled:hover:border-ink disabled:hover:bg-ink",
  signal:
    "border-signal bg-signal text-accent-ink hover:border-accent-hover hover:bg-accent-hover active:bg-signal disabled:hover:border-signal disabled:hover:bg-signal",
  secondary:
    "border-edge bg-transparent text-ink hover:bg-paper-sunk active:bg-paper-sunk disabled:hover:bg-transparent",
  quiet:
    "border-transparent bg-transparent text-moss hover:bg-paper-sunk hover:text-ink active:bg-paper-sunk",
  danger:
    "border-danger bg-transparent text-danger hover:bg-danger hover:text-paper active:bg-danger",
};

const SIZES: Record<Size, string> = {
  sm: "min-h-11 px-3.5 text-xs",
  md: "min-h-12 px-4 text-sm max-md:min-h-12",
};

export function buttonClass(
  variant: Variant = "secondary",
  size: Size = "md",
  extra = "",
): string {
  return [
    "inline-flex select-none items-center justify-center gap-2 rounded-xl border font-medium",
    "transition-[color,background-color,border-color,transform] active:scale-[0.98]",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper",
    "disabled:cursor-not-allowed disabled:opacity-45 disabled:active:scale-100",
    VARIANTS[variant],
    SIZES[size],
    extra,
  ].join(" ");
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

export function Button({
  variant = "secondary",
  size = "md",
  className = "",
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button type={type} className={buttonClass(variant, size, className)} {...props} />
  );
}
