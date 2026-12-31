"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactElement, SVGProps } from "react";

import {
  BridgeIcon,
  RulesIcon,
  SettingsIcon,
  StarIcon,
} from "@/components/ui/icons";
import { useI18n } from "@/lib/i18n";

type IconProps = SVGProps<SVGSVGElement>;

function ChatsIcon(props: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <path d="M4.5 6.5h15v9.5h-8l-4.2 3.2V16H4.5z" />
      <path d="M8.5 10.2h7M8.5 12.8h4.5" />
    </svg>
  );
}

export interface ShellDockItem {
  id: "chats" | "sources" | "saved" | "rules" | "settings";
  href: string;
  label: string;
  icon: (props: IconProps) => ReactElement;
}

export interface ShellDockProps {
  /** Unread conversations; shown as a badge while Chats is not the active tab. */
  unreadCount?: number;
  className?: string;
}

/**
 * Mobile-web destination dock, matching the mobile app's floating capsule:
 * a dark rounded shell with an accent-tinted pill that expands on the active
 * destination to show its label inline. Hidden on md+ where the StatusSpine
 * owns navigation.
 */
export function ShellDock({ unreadCount = 0, className = "" }: ShellDockProps) {
  const pathname = usePathname() ?? "/app";
  const { t } = useI18n();

  const items: ShellDockItem[] = [
    { id: "chats", href: "/app", label: "Chats", icon: ChatsIcon },
    {
      id: "sources",
      href: "/app/sources",
      label: t("nav.sources"),
      icon: BridgeIcon,
    },
    { id: "saved", href: "/app/saved", label: "Saved", icon: StarIcon },
    { id: "rules", href: "/app/rules", label: "Rules", icon: RulesIcon },
    {
      id: "settings",
      href: "/app/settings",
      label: t("nav.settings"),
      icon: SettingsIcon,
    },
  ];

  const isActive = (item: ShellDockItem) => {
    if (item.id === "chats") {
      return pathname === "/app" || pathname.startsWith("/app/chat/");
    }
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  };

  // Conversations own the bottom edge (composer + safe area), so the dock
  // stays out of /app/chat/* even if a future shell mounts it globally.
  if (pathname === "/app/chat" || pathname.startsWith("/app/chat/")) {
    return null;
  }

  const activeId = items.find(isActive)?.id ?? null;
  const badge = activeId === "chats" ? 0 : unreadCount;

  return (
    <nav
      aria-label="Workspace sections"
      className={`shell-dock shrink-0 bg-paper px-3 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:hidden ${className}`}
    >
      <div className="mx-auto flex max-w-[26rem] items-center gap-1 rounded-full border border-rule bg-spine p-1.5 shadow-[0_6px_20px_rgba(0,0,0,0.28)]">
        {items.map((item) => {
          const active = item.id === activeId;
          const Icon = item.icon;
          const showBadge = item.id === "chats" && badge > 0;
          return (
            <Link
              key={item.id}
              href={item.href}
              aria-current={active ? "page" : undefined}
              aria-label={
                showBadge ? `${item.label}, ${badge} unread` : item.label
              }
              className={`relative flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-3 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal ${
                active
                  ? "flex-1 bg-[color-mix(in_srgb,var(--color-signal)_18%,transparent)] text-spine-signal"
                  : "text-spine-soft hover:bg-[color-mix(in_srgb,var(--color-spine-ink)_8%,transparent)] hover:text-spine-ink"
              }`}
            >
              <Icon className="h-5 w-5 shrink-0" />
              {active ? (
                <span className="max-w-28 truncate text-2xs font-semibold text-spine-ink">
                  {item.label}
                </span>
              ) : null}
              {showBadge ? (
                <span
                  aria-hidden="true"
                  className="absolute top-1 right-1 inline-flex min-h-4 min-w-4 items-center justify-center rounded-full bg-signal px-1 text-[10px] leading-4 font-semibold text-paper"
                >
                  {badge > 99 ? "99+" : badge}
                </span>
              ) : null}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
