import type { ButtonHTMLAttributes, ReactNode } from "react";

type IconButtonSize = "sm" | "md";
type IconButtonTone = "default" | "danger";

interface IconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> {
  /** Accessible name, also used as the native tooltip unless `tooltip` is set. */
  label: string;
  /** Icon element, e.g. `<CloseIcon className="h-5 w-5" />`. */
  icon: ReactNode;
  /** Optional hover/focus tooltip copy; defaults to `label`. */
  tooltip?: string;
  size?: IconButtonSize;
  tone?: IconButtonTone;
}

const SIZES: Record<IconButtonSize, string> = {
  sm: "h-11 w-11 rounded-xl [&_svg]:h-[18px] [&_svg]:w-[18px]",
  md: "h-12 w-12 rounded-xl [&_svg]:h-5 [&_svg]:w-5",
};

const TONES: Record<IconButtonTone, string> = {
  default: "text-moss hover:bg-paper-sunk hover:text-ink",
  danger: "text-danger hover:bg-danger hover:text-paper",
};

/** Square YORD icon button: touch-sized 44/48 dp, rounded control, pink focus ring. */
export function IconButton({
  label,
  icon,
  tooltip,
  size = "sm",
  tone = "default",
  className = "",
  type = "button",
  ...props
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={tooltip ?? label}
      className={[
        "inline-grid shrink-0 place-items-center transition-colors active:scale-[0.97]",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper",
        "disabled:cursor-not-allowed disabled:opacity-45 disabled:active:scale-100",
        SIZES[size],
        TONES[tone],
        className,
      ].join(" ")}
      {...props}
    >
      {icon}
    </button>
  );
}
