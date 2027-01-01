"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { shownName, type WhatsAppStatus } from "@ppipac/contracts";
import type { ReactElement, SVGProps } from "react";

import { useConnections } from "@/components/connections-provider";
import { useAuth } from "@/components/providers";
import { useRealtime } from "@/components/realtime-provider";
import { Button, buttonClass } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import {
  BridgeIcon,
  ChevronRightIcon,
  LockIcon,
  RulesIcon,
  SettingsIcon,
  StarIcon,
  SyncIcon,
} from "@/components/ui/icons";
import type { BridgeAccount } from "@/lib/beta";
import { initials } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { RealtimeConnection } from "@/lib/ws";
import { whatsappUiState } from "@/lib/whatsapp-status";

type NodeState = "on" | "off" | "partial" | "error";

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

interface Circuit {
  key: "vault" | "sources" | "sync";
  name: string;
  state: string;
  node: NodeState;
  action: string;
  icon: React.ReactNode;
  onAction: () => void;
}

function StateGlyph({
  state,
  className = "h-3 w-3",
}: {
  state: NodeState;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 12 12"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {state === "on" ? <rect x="1" y="1" width="10" height="10" fill="currentColor" /> : null}
      {state === "off" ? (
        <rect
          x="1.5"
          y="1.5"
          width="9"
          height="9"
          fill="none"
          stroke="currentColor"
          strokeWidth="1"
        />
      ) : null}
      {state === "partial" ? (
        <>
          <rect
            x="1.5"
            y="1.5"
            width="9"
            height="9"
            fill="none"
            stroke="currentColor"
            strokeWidth="1"
          />
          <path d="M2 2h4v8H2z" fill="currentColor" />
        </>
      ) : null}
      {state === "error" ? (
        <path
          d="m1.5 1.5 9 9m0-9-9 9"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.25"
        />
      ) : null}
    </svg>
  );
}

function bridgeCircuitState(
  bridge: WhatsAppStatus | null,
  suspended: boolean,
): { state: string; node: NodeState } {
  if (suspended) return { state: "Unavailable", node: "error" };
  if (!bridge) return { state: "Unknown", node: "off" };
  switch (whatsappUiState(bridge)) {
    case "connected":
      return { state: "Connected", node: "on" };
    case "reconnecting":
      return { state: "Reconnecting", node: "partial" };
    case "pairing":
      return { state: "Pairing", node: "partial" };
    case "error":
      return { state: "Error", node: "error" };
    case "disconnected":
      return { state: "Disconnected", node: "off" };
  }
}

function sourcesCircuitState(accounts: BridgeAccount[]): {
  state: string;
  node: NodeState;
} {
  if (accounts.length === 0) return { state: "None", node: "off" };
  const connected = accounts.filter((account) => account.status === "connected").length;
  const connecting = accounts.filter(
    (account) =>
      account.status === "connecting" || account.status === "reconnecting",
  ).length;
  const errors = accounts.filter((account) => account.status === "error").length;
  if (errors > 0) return { state: "Account error", node: "error" };
  if (connected === accounts.length) return { state: "Connected", node: "on" };
  if (connected > 0 || connecting > 0) {
    return { state: `${connected}/${accounts.length}`, node: "partial" };
  }
  return { state: "Stopped", node: "off" };
}

function syncCircuitState(connection: RealtimeConnection): {
  state: string;
  node: NodeState;
} {
  switch (connection) {
    case "open":
      return { state: "Live", node: "on" };
    case "connecting":
      return { state: "Connecting", node: "partial" };
    case "reconnecting":
      return { state: "Reconnecting", node: "partial" };
    case "idle":
      return { state: "Paused", node: "off" };
  }
}

function useCircuits({ onLock }: { onLock: () => void }): Circuit[] {
  const { locked, storageMode } = useAuth();
  const { connection, bridgeStatus, retryNow } = useRealtime();
  const { accounts, accountsAvailable } = useConnections();
  const router = useRouter();

  const sources = accountsAvailable
    ? sourcesCircuitState(accounts)
    : bridgeCircuitState(bridgeStatus, false);
  const sync = syncCircuitState(connection);

  return [
    {
      key: "vault",
      name: "Vault",
      state: storageMode === "plain" ? "Plain" : locked ? "Locked" : "Unlocked",
      node: storageMode === "plain" ? "off" : locked ? "off" : "on",
      action:
        storageMode === "plain"
          ? "Storage settings"
          : locked
            ? "Unlock"
            : "Lock now",
      icon: <LockIcon className="h-[18px] w-[18px]" />,
      onAction: () => {
        if (storageMode === "plain") router.push("/app/settings");
        else if (locked) router.push("/unlock");
        else onLock();
      },
    },
    {
      key: "sources",
      name: accountsAvailable ? "Sources" : "WhatsApp",
      state: sources.state,
      node: sources.node,
      action: accountsAvailable ? "Manage sources" : "Manage connection",
      icon: <BridgeIcon className="h-[18px] w-[18px]" />,
      onAction: () => router.push("/app/sources"),
    },
    {
      key: "sync",
      name: "Sync",
      state: sync.state,
      node: sync.node,
      action: connection === "open" ? "Refresh connection" : "Reconnect now",
      icon: <SyncIcon className="h-[18px] w-[18px]" />,
      onAction: () => {
        retryNow();
      },
    },
  ];
}

function RailLink({
  href,
  label,
  ariaLabel,
  active,
  icon,
}: {
  href: string;
  label: string;
  ariaLabel: string;
  active: boolean;
  icon: ReactElement;
}) {
  return (
    <Link
      href={href}
      aria-label={ariaLabel}
      aria-current={active ? "page" : undefined}
      className={`yord-dock-item w-11 shrink-0 gap-0.5 rounded-full px-0.5 py-1 text-center transition-colors hover:bg-[color-mix(in_srgb,var(--color-spine-ink)_8%,transparent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spine-signal focus-visible:ring-inset xl:w-14 ${
        active ? "is-active" : ""
      }`}
    >
      {icon}
      <span className="max-w-full truncate text-[11px] leading-[13px]">
        {label}
      </span>
    </Link>
  );
}

export function StatusSpine({ onLock }: { onLock: () => void }) {
  const { user, locked } = useAuth();
  const { t } = useI18n();
  const pathname = usePathname() ?? "/app";
  const circuits = useCircuits({ onLock });

  const chatsActive = pathname === "/app" || pathname.startsWith("/app/chat/");
  const sectionActive = (href: string) =>
    pathname === href || pathname.startsWith(`${href}/`);

  return (
    <aside
      className="hidden w-14 shrink-0 flex-col border-r border-[var(--color-shell-line)] bg-spine text-spine-ink md:flex xl:w-[72px]"
      aria-label="Workspace"
    >
      <Link
        href="/app"
        className="grid min-h-14 shrink-0 place-items-center text-spine-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spine-signal focus-visible:ring-inset"
        aria-label="ppipac workspace"
      >
        <span className="font-display text-xl leading-none font-bold tracking-[-0.06em]">
          pp
        </span>
      </Link>

      <nav
        aria-label="Workspace sections"
        className="flex flex-col items-center gap-1 px-1.5"
      >
        <RailLink
          href="/app"
          label="Chats"
          ariaLabel="Chats"
          active={chatsActive}
          icon={<ChatsIcon className="h-[22px] w-[22px]" />}
        />
        <RailLink
          href="/app/sources"
          label={t("nav.sources")}
          ariaLabel="Sources and accounts"
          active={sectionActive("/app/sources")}
          icon={<BridgeIcon className="h-[22px] w-[22px]" />}
        />
        <RailLink
          href="/app/saved"
          label="Saved"
          ariaLabel="Saved messages"
          active={sectionActive("/app/saved")}
          icon={<StarIcon className="h-[22px] w-[22px]" />}
        />
        <RailLink
          href="/app/rules"
          label="Rules"
          ariaLabel="Automation rules"
          active={sectionActive("/app/rules")}
          icon={<RulesIcon className="h-[22px] w-[22px]" />}
        />
      </nav>

      <span
        aria-hidden="true"
        className="mx-auto my-2 h-px w-8 shrink-0 bg-[var(--color-shell-line)]"
      />

      <div className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto px-1.5 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {circuits.map((circuit) => (
          <button
            key={circuit.key}
            type="button"
            onClick={circuit.onAction}
            title={`${circuit.name}: ${circuit.state}. ${circuit.action}`}
            className="group flex min-h-11 w-11 shrink-0 flex-col items-center gap-0.5 rounded-full px-0.5 py-1.5 text-center transition-colors hover:bg-[color-mix(in_srgb,var(--color-spine-ink)_8%,transparent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spine-signal focus-visible:ring-inset xl:w-14"
            aria-label={`${circuit.name}: ${circuit.state}. ${circuit.action}`}
          >
            <span
              className={`grid h-4 place-items-center ${
                circuit.node === "error"
                  ? "text-spine-signal"
                  : circuit.node === "on"
                    ? "text-spine-strong"
                    : "text-spine-soft"
              }`}
            >
              <StateGlyph state={circuit.node} className="h-3.5 w-3.5" />
            </span>
            <span className="max-w-full truncate text-[11px] leading-[13px] font-medium text-spine-ink">
              {circuit.name}
            </span>
            <span className="hidden max-w-full truncate text-[11px] leading-[13px] text-spine-soft xl:block">
              {circuit.state}
            </span>
            <span className="sr-only">{circuit.action}</span>
          </button>
        ))}
      </div>

      <div className="mt-auto flex flex-col items-center border-t border-[var(--color-shell-line)] py-2">
        <Link
          href="/app/settings"
          className={`yord-dock-item w-11 shrink-0 gap-1 rounded-full px-0.5 py-1 text-center transition-colors hover:bg-[color-mix(in_srgb,var(--color-spine-ink)_8%,transparent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spine-signal focus-visible:ring-inset xl:w-14 ${
            sectionActive("/app/settings") ? "is-active" : ""
          }`}
          aria-current={sectionActive("/app/settings") ? "page" : undefined}
          aria-label={`Account settings for ${user ? shownName(user) : "this account"}`}
        >
          <span className="grid h-7 w-7 place-items-center rounded-full border border-spine-soft text-[11px] leading-none font-semibold text-spine-ink">
            {initials(user ? shownName(user) : "?")}
          </span>
          <span className="max-w-full truncate text-[11px] leading-[13px]">
            {t("nav.settings")}
          </span>
        </Link>
      </div>
      <span className="sr-only">
        {locked ? "Vault locked" : "Vault unlocked"}
      </span>
    </aside>
  );
}

export function StatusSheet({
  open,
  onClose,
  onLock,
  title,
}: {
  open: boolean;
  onClose: () => void;
  onLock: () => void;
  /** Optional sheet heading (the mobile Account dock opens it as "Account"). */
  title?: string;
}) {
  const { user, locked, storageMode } = useAuth();
  const { t } = useI18n();
  const circuits = useCircuits({ onLock });
  const vaultNote = locked
    ? t("status.lockedBody")
    : storageMode === "plain"
      ? t("status.plainBody")
      : t("status.unlockedBody");

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title ?? t("status.title")}
      description={vaultNote}
    >
      <div className="yord-row-list">
        {circuits.map((circuit) => (
          <div
            key={circuit.key}
            className="flex flex-wrap items-center gap-3 py-2"
          >
            <span
              className={`grid h-10 w-10 shrink-0 place-items-center rounded-full border border-rule bg-paper-sunk ${
                circuit.node === "error" ? "text-danger" : "text-moss"
              }`}
            >
              {circuit.icon}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-ui font-medium text-ink">{circuit.name}</p>
              <p className="text-meta text-moss">
                {circuit.state} · {circuit.action}
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              className="shrink-0"
              onClick={() => {
                circuit.onAction();
                onClose();
              }}
            >
              {circuit.action}
            </Button>
          </div>
        ))}
      </div>

      <div className="mt-4 border-t border-rule pt-3">
        <nav aria-label="Account sections" className="flex flex-col">
          <Link
            href="/app/sources"
            onClick={onClose}
            className="flex min-h-12 items-center gap-3 border-b border-rule px-1 text-ui text-ink transition-colors last:border-b-0 hover:bg-paper-sunk focus-visible:bg-paper-sunk focus-visible:outline-none"
          >
            <span aria-hidden="true" className="grid h-5 w-5 shrink-0 place-items-center text-moss">
              <BridgeIcon className="h-[18px] w-[18px]" />
            </span>
            <span className="min-w-0 flex-1 truncate">{t("status.manageAccounts")}</span>
            <ChevronRightIcon aria-hidden="true" className="h-4 w-4 shrink-0 text-moss" />
          </Link>
          <Link
            href="/app/saved"
            onClick={onClose}
            className="flex min-h-12 items-center gap-3 border-b border-rule px-1 text-ui text-ink transition-colors last:border-b-0 hover:bg-paper-sunk focus-visible:bg-paper-sunk focus-visible:outline-none"
          >
            <span aria-hidden="true" className="grid h-5 w-5 shrink-0 place-items-center text-moss">
              <StarIcon className="h-[18px] w-[18px]" />
            </span>
            <span className="min-w-0 flex-1 truncate">{t("nav.saved")}</span>
            <ChevronRightIcon aria-hidden="true" className="h-4 w-4 shrink-0 text-moss" />
          </Link>
          <Link
            href="/app/rules"
            onClick={onClose}
            className="flex min-h-12 items-center gap-3 border-b border-rule px-1 text-ui text-ink transition-colors last:border-b-0 hover:bg-paper-sunk focus-visible:bg-paper-sunk focus-visible:outline-none"
          >
            <span aria-hidden="true" className="grid h-5 w-5 shrink-0 place-items-center text-moss">
              <RulesIcon className="h-[18px] w-[18px]" />
            </span>
            <span className="min-w-0 flex-1 truncate">{t("rules.title")}</span>
            <ChevronRightIcon aria-hidden="true" className="h-4 w-4 shrink-0 text-moss" />
          </Link>
        </nav>
      </div>

      <div className="mt-4 border-t border-rule pt-3">
        <p className="text-meta text-moss">
          {t("status.signedInAs", { username: user?.username ?? "unknown" })}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Link
            href="/app/settings#account"
            onClick={onClose}
            className={buttonClass("secondary", "sm")}
          >
            <SettingsIcon aria-hidden="true" className="h-4 w-4" />
            {t("settings.account")}
          </Link>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              onLock();
              onClose();
            }}
          >
            <LockIcon aria-hidden="true" className="h-4 w-4" />
            {t("nav.lockNow")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
