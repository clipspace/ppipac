import type { ButtonHTMLAttributes } from "react";

type Variant = "primary" | "secondary" | "quiet" | "danger";
type Size = "sm" | "md";

const VARIANTS: Record<Variant, string> = {
  primary:
    "border-ink bg-ink text-paper hover:border-signal hover:bg-signal disabled:hover:bg-ink",
  secondary:
    "border-edge bg-transparent text-ink hover:bg-paper-sunk disabled:hover:bg-transparent",
  quiet:
    "border-transparent bg-transparent text-moss hover:bg-paper-sunk hover:text-ink",
  danger:
    "border-danger bg-transparent text-danger hover:bg-danger hover:text-paper",
};

const SIZES: Record<Size, string> = {
  sm: "min-h-9 px-2.5 text-xs",
  md: "min-h-11 px-3.5 text-sm max-md:min-h-12",
};

export function buttonClass(
  variant: Variant = "secondary",
  size: Size = "md",
  extra = "",
): string {
  return [
    "inline-flex items-center justify-center gap-2 rounded-control border font-medium",
    "transition-colors disabled:cursor-not-allowed disabled:opacity-50",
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
