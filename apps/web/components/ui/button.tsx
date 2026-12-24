import type { ButtonHTMLAttributes } from "react";

export type Variant =
  | "primary"
  | "secondary"
  | "tonal"
  | "outlined"
  | "quiet"
  | "text"
  | "elevated"
  | "danger";
type Size = "sm" | "md";

const VARIANTS: Record<Variant, string> = {
  primary:
    "border-transparent bg-primary text-on-primary disabled:border-transparent disabled:bg-on-surface/12 disabled:text-on-surface/38",
  tonal:
    "border-transparent bg-secondary-container text-on-secondary-container disabled:border-transparent disabled:bg-on-surface/12 disabled:text-on-surface/38",
  secondary:
    "border-outline bg-transparent text-primary disabled:border-on-surface/12 disabled:text-on-surface/38",
  outlined:
    "border-outline bg-transparent text-primary disabled:border-on-surface/12 disabled:text-on-surface/38",
  quiet:
    "border-transparent bg-transparent text-primary disabled:text-on-surface/38",
  text: "border-transparent bg-transparent text-primary disabled:text-on-surface/38",
  elevated:
    "border-transparent bg-surface-container-low text-primary shadow-[var(--md-sys-elevation-level1)] hover:shadow-[var(--md-sys-elevation-level2)] disabled:bg-on-surface/12 disabled:text-on-surface/38 disabled:shadow-none",
  danger:
    "border-transparent bg-error text-on-error disabled:border-transparent disabled:bg-on-surface/12 disabled:text-on-surface/38",
};

const SIZES: Record<Size, string> = {
  sm: "min-h-10 px-4 text-label-large max-md:min-h-12",
  md: "min-h-10 px-6 text-label-large max-md:min-h-12",
};

export function buttonClass(
  variant: Variant = "secondary",
  size: Size = "md",
  extra = "",
): string {
  return [
    "m3-state inline-flex items-center justify-center gap-2 rounded-full border font-medium",
    "transition-[color,background-color,border-color,box-shadow]",
    "disabled:cursor-not-allowed disabled:shadow-none",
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
