"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactElement, type SVGProps } from "react";

import { useAuth } from "@/components/providers";
import { useRealtime } from "@/components/realtime-provider";
import { StatusSheet } from "@/components/status-spine";
import { SettingsIcon } from "@/components/ui/icons";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";

type IconProps = SVGProps<SVGSVGElement>;

function ChatsIcon(props: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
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

function AccountIcon(props: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" />
    </svg>
  );
}

type DockItemId = "messages" | "clipPal" | "settings" | "account";

interface DockItem {
  id: DockItemId;
  label: string;
  href?: string;
  icon: (props: IconProps) => ReactElement;
  onSelect?: () => void;
}

export interface ShellDockProps {
  /** Unread conversations; shown as a badge while Messages is not the active tab. */
  unreadCount?: number;
  className?: string;
}

/**
 * Mobile-web destination dock, mirroring the native app's floating capsule:
 * 12 px inset, max(safe area, 8 px) bottom gap, 56 px tall capsule with a 28 px
 * radius, and four destinations (Messages, clip pal, Settings, Account). The
 * focused tab expands into a 15 % accent-tinted pill with its 13 px label
 * inline. Hidden on md+ where the StatusSpine owns navigation.
 *
 * Native's optional Experimental feed has no web route yet, so the dock keeps
 * the four permanent destinations. Saved and Rules live in the Account sheet
 * (alongside status and Lock now) so they stay one tap away without exceeding
 * the four-item capsule.
 */
export function ShellDock({ unreadCount = 0, className = "" }: ShellDockProps) {
  const pathname = usePathname() ?? "/app";
  const router = useRouter();
  const { t } = useI18n();
  const { pushToast } = useToast();
  const { lock, locked } = useAuth();
  const { connection } = useRealtime();
  const [accountOpen, setAccountOpen] = useState(false);
  const [openingClipPal, setOpeningClipPal] = useState(false);

  if (pathname === "/app/chat" || pathname.startsWith("/app/chat/")) {
    return null;
  }

  const items: DockItem[] = [
    {
      id: "messages",
      href: "/app",
      label: t("nav.conversations"),
      icon: ChatsIcon,
    },
    {
      id: "clipPal",
      label: "clip pal",
      icon: () => (
        <span className="grid h-[22px] w-[22px] place-items-center rounded-full bg-[var(--color-accent-tint-15)] text-[9px] leading-none font-semibold tracking-tight text-spine-signal">
          cp
        </span>
      ),
      onSelect: () => {
        if (openingClipPal) return;
        setOpeningClipPal(true);
        void api
          .openAssistantChat()
          .then((chat) => router.push(`/app/chat/${chat.id}`))
          .catch(() => {
            pushToast({ message: t("newChat.errGeneric"), tone: "error" });
          })
          .finally(() => setOpeningClipPal(false));
      },
    },
    {
      id: "settings",
      href: "/app/settings",
      label: t("nav.settings"),
      icon: SettingsIcon,
    },
    {
      id: "account",
      label: t("settings.account"),
      icon: AccountIcon,
      onSelect: () => setAccountOpen(true),
    },
  ];

  const sectionActive = (href: string) =>
    pathname === href || pathname.startsWith(`${href}/`);
  const activeId: DockItemId | null =
    pathname === "/app" || pathname === "/app/"
      ? "messages"
      : sectionActive("/app/settings")
        ? "settings"
        : sectionActive("/app/sources") ||
            sectionActive("/app/saved") ||
            sectionActive("/app/rules")
          ? "account"
          : null;
  const badge = activeId === "messages" ? 0 : unreadCount;
  const statusDot =
    locked || connection !== "open" ? "bg-moss" : "bg-signal";
  const itemClass = (active: boolean) =>
    [
      "relative flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-3.5",
      "transition-[background-color,color,flex-grow] duration-200 motion-reduce:transition-none",
      "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal",
      active
        ? "flex-1 bg-[var(--color-accent-tint-15)] text-spine-signal"
        : "flex-none text-spine-soft hover:bg-[color-mix(in_srgb,var(--color-spine-ink)_8%,transparent)] hover:text-spine-ink",
    ].join(" ");

  return (
    <nav
      aria-label="Workspace sections"
      className={`shell-dock shrink-0 bg-transparent px-3 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:hidden ${className}`}
    >
      <div className="mx-auto flex h-14 max-w-[26rem] items-center gap-0.5 rounded-[28px] border border-shell-line bg-spine p-1.5 text-spine-soft shadow-[var(--shadow-dock)]">
        {items.map((item) => {
          const active = item.id === activeId;
          const Icon = item.icon;
          const showBadge = item.id === "messages" && badge > 0;
          const ariaLabel = showBadge
            ? `${item.label}, ${badge} unread`
            : item.label;
          const content = (
            <>
              <span
                aria-hidden="true"
                className="relative grid h-[22px] w-[22px] shrink-0 place-items-center"
              >
                <Icon className="h-[22px] w-[22px]" />
                {item.id === "account" ? (
                  <span
                    className={`absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full border border-spine ${statusDot}`}
                  />
                ) : null}
              </span>
              {active ? (
                <span className="max-w-28 truncate text-[13px] leading-5 font-semibold text-spine-ink">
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
            </>
          );

          if (item.href) {
            return (
              <Link
                key={item.id}
                href={item.href}
                aria-current={active ? "page" : undefined}
                aria-label={ariaLabel}
                className={itemClass(active)}
              >
                {content}
              </Link>
            );
          }
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onSelect}
              disabled={item.id === "clipPal" && openingClipPal}
              aria-current={active ? "page" : undefined}
              aria-label={ariaLabel}
              className={`${itemClass(active)} disabled:opacity-60`}
            >
              {content}
            </button>
          );
        })}
      </div>

      <StatusSheet
        open={accountOpen}
        onClose={() => setAccountOpen(false)}
        onLock={() => {
          void lock().finally(() => router.push("/unlock"));
        }}
        title={t("settings.account")}
      />
    </nav>
  );
}
