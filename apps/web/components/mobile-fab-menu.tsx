"use client";

import type { ReactNode } from "react";

import { CloseIcon, PaperclipIcon } from "@/components/ui/icons";
import { useI18n } from "@/lib/i18n";

export interface MobileFabItem {
  key: string;
  label: string;
  icon: ReactNode;
  onPress: () => void;
  disabled?: boolean;
}

/**
 * Mobile inbox speed-dial, matching native `fab-menu.tsx`: a 60 px signal FAB
 * opening a stack of 48 px action pills. Restricted to touch layouts (`md:hidden`
 * by the caller); desktop keeps its existing header actions.
 */
export function MobileFabMenu({
  open,
  onToggle,
  items,
  bottom = 18,
  className = "",
}: {
  open: boolean;
  onToggle: () => void;
  items: MobileFabItem[];
  /** Distance from the bottom of the inbox list surface. */
  bottom?: number;
  className?: string;
}) {
  const { t } = useI18n();

  return (
    <div
      className={`pointer-events-none absolute right-4 z-30 flex flex-col items-end md:hidden ${className}`}
      style={{ bottom }}
    >
      <div
        aria-hidden={!open}
        className={`mb-3.5 flex flex-col items-end gap-2.5 ${
          open ? "pointer-events-auto" : "pointer-events-none"
        }`}
      >
        {items.map((item, index) => {
          // Nearest pill arrives first when opening.
          const rank = items.length - 1 - index;
          return (
            <button
              key={item.key}
              type="button"
              tabIndex={open ? 0 : -1}
              disabled={item.disabled}
              onClick={item.onPress}
              style={{
                transitionDelay: open ? `${rank * 40}ms` : "0ms",
              }}
              className={[
                "inline-flex min-h-12 min-w-12 items-center justify-center gap-2.5",
                "rounded-full border border-rule bg-paper-raised px-[18px] py-2.5",
                "text-ui leading-5 text-ink shadow-[var(--shadow-card)]",
                "transition-[opacity,transform] duration-150 ease-[var(--ease-out)] motion-reduce:transition-none",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal",
                "focus-visible:ring-offset-2 focus-visible:ring-offset-paper",
                "active:scale-[0.98] motion-reduce:active:scale-100 disabled:opacity-45",
                open
                  ? "translate-y-0 scale-100 opacity-100"
                  : "translate-y-4 scale-95 opacity-0",
              ].join(" ")}
            >
              <span aria-hidden="true" className="grid h-5 w-5 shrink-0 place-items-center">
                {item.icon}
              </span>
              {item.label}
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={onToggle}
        aria-label={open ? t("compose.close") : t("compose.open")}
        aria-expanded={open}
        aria-haspopup="menu"
        className={[
          "pointer-events-auto grid h-[60px] w-[60px] shrink-0 place-items-center",
          "rounded-full bg-signal text-paper shadow-[var(--shadow-dock)]",
          "transition-transform duration-150 motion-reduce:transition-none",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal",
          "focus-visible:ring-offset-2 focus-visible:ring-offset-paper",
          "active:scale-[0.95] motion-reduce:active:scale-100",
        ].join(" ")}
      >
        <span aria-hidden="true" className="relative grid h-[26px] w-[26px] place-items-center">
          <span
            className={`absolute inset-0 grid place-items-center transition-[opacity,transform] duration-150 ease-[var(--ease-out)] motion-reduce:transition-none ${
              open ? "-rotate-45 scale-75 opacity-0" : "rotate-0 scale-100 opacity-100"
            }`}
          >
            <PaperclipIcon className="h-[26px] w-[26px]" />
          </span>
          <span
            className={`absolute inset-0 grid place-items-center transition-[opacity,transform] duration-150 ease-[var(--ease-out)] motion-reduce:transition-none ${
              open ? "rotate-0 scale-100 opacity-100" : "rotate-45 scale-75 opacity-0"
            }`}
          >
            <CloseIcon className="h-[26px] w-[26px]" />
          </span>
        </span>
      </button>
    </div>
  );
}
