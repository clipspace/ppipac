"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { shownName, type WhatsAppStatus } from "@ppipac/contracts";

import { useConnections } from "@/components/connections-provider";
import { useAuth } from "@/components/providers";
import { useRealtime } from "@/components/realtime-provider";
import { Modal } from "@/components/ui/dialog";
import {
  BridgeIcon,
  LockIcon,
  RulesIcon,
  SettingsIcon,
  StarIcon,
  SyncIcon,
} from "@/components/ui/icons";
import type { BridgeAccount } from "@/lib/beta";
import { initials } from "@/lib/format";
import type { RealtimeConnection } from "@/lib/ws";
import { whatsappUiState } from "@/lib/whatsapp-status";

type NodeState = "on" | "off" | "partial" | "error";

interface Circuit {
  key: "vault" | "sources" | "sync";
  name: string;
  state: string;
  node: NodeState;
  action: string;
  icon: React.ReactNode;
  onAction: () => void;
}

function StateGlyph({ state }: { state: NodeState }) {
  return (
    <svg
      viewBox="0 0 12 12"
      className="h-3 w-3"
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
      icon: <LockIcon className="h-3.5 w-3.5" />,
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
      icon: <BridgeIcon className="h-3.5 w-3.5" />,
      onAction: () => router.push("/app/sources"),
    },
    {
      key: "sync",
      name: "Sync",
      state: sync.state,
      node: sync.node,
      action: connection === "open" ? "Refresh connection" : "Reconnect now",
      icon: <SyncIcon className="h-3.5 w-3.5" />,
      onAction: () => {
        retryNow();
      },
    },
  ];
}

export function StatusSpine({ onLock }: { onLock: () => void }) {
  const { user, locked } = useAuth();
  const circuits = useCircuits({ onLock });

  return (
    <aside className="hidden w-14 shrink-0 flex-col bg-spine text-spine-ink md:flex xl:w-[72px]">
      <Link
        href="/app"
        className="font-display grid h-16 place-items-center text-xl leading-none font-semibold tracking-[-0.06em] text-spine-ink focus-visible:outline-spine-signal"
        aria-label="ppipac workspace"
      >
        pp
      </Link>

      <Link
        href="/app/saved"
        className="flex w-full flex-col items-center gap-1 px-1 py-2 text-spine-soft hover:text-spine-ink focus-visible:outline-spine-signal"
        aria-label="Saved messages"
      >
        <StarIcon className="h-4 w-4" />
        <span className="text-[10px] leading-none">Saved</span>
      </Link>

      <Link
        href="/app/rules"
        className="flex w-full flex-col items-center gap-1 px-1 py-2 text-spine-soft hover:text-spine-ink focus-visible:outline-spine-signal"
        aria-label="Automation rules"
      >
        <RulesIcon className="h-4 w-4" />
        <span className="text-[10px] leading-none">Rules</span>
      </Link>

      <div className="relative flex flex-1 flex-col items-center">
        <span className="spine-hairline" aria-hidden="true" />
        <div className="relative z-10 flex w-full flex-col">
          {circuits.map((circuit) => (
            <button
              key={circuit.key}
              type="button"
              onClick={circuit.onAction}
              className="group flex w-full flex-col items-center gap-1.5 px-1 py-4 text-center text-spine-soft transition-colors hover:bg-[color-mix(in_srgb,var(--color-spine-ink)_7%,transparent)] hover:text-spine-ink focus-visible:outline-spine-signal"
              aria-label={`${circuit.name}: ${circuit.state}. ${circuit.action}`}
            >
              <span
                className={`status-node ${
                  circuit.node === "error"
                    ? "text-spine-signal"
                    : circuit.node === "on"
                      ? "text-spine-ink"
                      : "text-spine-soft"
                }`}
              >
                <StateGlyph state={circuit.node} />
              </span>
              <span className="text-2xs leading-4 font-medium text-spine-ink">
                {circuit.state}
              </span>
              <span className="hidden text-2xs leading-3 text-spine-soft xl:block">
                {circuit.name}
              </span>
              <span className="sr-only">{circuit.action}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="mt-auto flex flex-col items-center border-t border-[color-mix(in_srgb,var(--color-spine-ink)_14%,transparent)] py-3">
        <Link
          href="/app/settings"
          className="flex w-full flex-col items-center gap-1 px-1 py-2 text-spine-soft hover:text-spine-ink focus-visible:outline-spine-signal"
          aria-label={`Account settings for ${user ? shownName(user) : "this account"}`}
        >
          <span className="grid h-7 w-7 place-items-center rounded-full border border-spine-soft text-2xs font-semibold text-spine-ink">
            {initials(user ? shownName(user) : "?")}
          </span>
          <span className="hidden max-w-full truncate text-2xs xl:block">
            {user ? shownName(user) : "Account"}
          </span>
          <SettingsIcon className="h-3 w-3 xl:hidden" />
        </Link>
      </div>
      <span className="sr-only">{locked ? "Vault locked" : "Vault unlocked"}</span>
    </aside>
  );
}

export function MobileBar({ onOpenStatus }: { onOpenStatus: () => void }) {
  const { connection, bridgeStatus } = useRealtime();
  const { locked } = useAuth();
  const { accounts, accountsAvailable } = useConnections();
  const sources = accountsAvailable
    ? sourcesCircuitState(accounts)
    : bridgeCircuitState(bridgeStatus, false);
  const sync = syncCircuitState(connection);

  const summary = locked
    ? "Vault locked"
    : connection !== "open"
      ? sync.state === "Paused"
        ? "Sync paused"
        : `Sync ${sync.state.toLowerCase()}`
      : sources.state === "Connected"
        ? "Live"
        : sources.state;

  return (
    <header className="flex min-h-14 shrink-0 items-center justify-between gap-3 border-b border-rule bg-paper px-3 pt-[env(safe-area-inset-top)] md:hidden">
      <Link
        href="/app"
        className="font-display text-xl leading-none font-semibold tracking-[-0.05em]"
        aria-label="ppipac workspace"
      >
        ppipac
      </Link>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onOpenStatus}
          className="flex min-h-11 items-center gap-2 rounded-control px-2.5 text-xs text-moss hover:bg-paper-sunk hover:text-ink"
          aria-label={`Status: ${summary}. Open status panel.`}
        >
          <StateGlyph
            state={
              locked
                ? "off"
                : connection === "open"
                  ? sources.node === "error"
                    ? "error"
                    : "on"
                  : "partial"
            }
          />
          <span className="max-w-24 truncate">{summary}</span>
        </button>
        <Link
          href="/app/saved"
          className="grid h-11 w-11 place-items-center rounded-control text-moss hover:bg-paper-sunk hover:text-ink"
          aria-label="Saved messages"
        >
          <StarIcon className="h-5 w-5" />
        </Link>
        <Link
          href="/app/rules"
          className="grid h-11 w-11 place-items-center rounded-control text-moss hover:bg-paper-sunk hover:text-ink"
          aria-label="Automation rules"
        >
          <RulesIcon className="h-5 w-5" />
        </Link>
        <Link
          href="/app/sources"
          className="grid h-11 w-11 place-items-center rounded-control text-moss hover:bg-paper-sunk hover:text-ink"
          aria-label="Sources and accounts"
        >
          <BridgeIcon className="h-5 w-5" />
        </Link>
        <Link
          href="/app/settings"
          className="grid h-11 w-11 place-items-center rounded-control text-moss hover:bg-paper-sunk hover:text-ink"
          aria-label="Account settings"
        >
          <SettingsIcon className="h-5 w-5" />
        </Link>
      </div>
    </header>
  );
}

export function StatusSheet({
  open,
  onClose,
  onLock,
}: {
  open: boolean;
  onClose: () => void;
  onLock: () => void;
}) {
  const { user } = useAuth();
  const circuits = useCircuits({ onLock });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Status"
      description="The circuits that decide whether ppipac can work."
    >
      <div className="divide-y divide-rule">
        {circuits.map((circuit) => (
          <div key={circuit.key} className="flex items-center gap-3 py-3">
            <span
              className={`grid h-8 w-8 shrink-0 place-items-center border border-rule ${
                circuit.node === "error" ? "text-danger" : "text-ink"
              }`}
            >
              {circuit.icon}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-ink">{circuit.name}</p>
              <p className="text-xs text-moss">
                {circuit.state} · {circuit.action}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                circuit.onAction();
                onClose();
              }}
              className="min-h-11 shrink-0 rounded-control border border-edge px-3 text-xs font-medium text-ink hover:bg-paper-sunk"
            >
              {circuit.action}
            </button>
          </div>
        ))}
      </div>

      <div className="mt-5 border-t border-rule pt-4">
        <p className="text-xs text-moss">Signed in as {user?.username ?? "unknown"}</p>
        <Link
          href="/app/settings"
          onClick={onClose}
          className="mt-1 inline-block text-sm font-medium text-ink underline decoration-edge underline-offset-4 hover:decoration-signal"
        >
          Account settings
        </Link>
      </div>
    </Modal>
  );
}
