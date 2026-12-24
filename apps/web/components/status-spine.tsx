"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { WhatsAppStatus } from "@ppipac/contracts";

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
  switch (bridge.state) {
    case "connected":
      return { state: "Connected", node: "on" };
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
    (account) => account.status === "connecting",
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
  const pathname = usePathname();

  return (
    <aside className="hidden w-20 shrink-0 flex-col border-r border-outline-variant bg-surface-container text-on-surface md:flex">
      <Link
        href="/app"
        className="grid h-16 place-items-center text-title-large text-on-surface focus-visible:outline-primary"
        aria-label="ppipac workspace"
      >
        pp
      </Link>

      <Link
        href="/app/saved"
        className="m3-state flex w-full flex-col items-center gap-1 px-1 py-2 text-on-surface-variant focus-visible:outline-primary"
        aria-label="Saved messages"
      >
        <span
          className={`grid h-8 w-14 place-items-center rounded-full transition-[background-color,color] duration-[var(--md-sys-motion-duration-medium2)] ease-[var(--md-sys-motion-easing-emphasized)] ${
            pathname === "/app/saved"
              ? "bg-secondary-container text-on-secondary-container"
              : ""
          }`}
        >
          <StarIcon className="h-5 w-5" />
        </span>
        <span className={`text-label-medium ${pathname === "/app/saved" ? "text-on-surface" : "text-on-surface-variant"}`}>Saved</span>
      </Link>

      <Link
        href="/app/rules"
        className="m3-state flex w-full flex-col items-center gap-1 px-1 py-2 text-on-surface-variant focus-visible:outline-primary"
        aria-label="Automation rules"
      >
        <span
          className={`grid h-8 w-14 place-items-center rounded-full transition-[background-color,color] duration-[var(--md-sys-motion-duration-medium2)] ease-[var(--md-sys-motion-easing-emphasized)] ${
            pathname === "/app/rules"
              ? "bg-secondary-container text-on-secondary-container"
              : ""
          }`}
        >
          <RulesIcon className="h-5 w-5" />
        </span>
        <span className={`text-label-medium ${pathname === "/app/rules" ? "text-on-surface" : "text-on-surface-variant"}`}>Rules</span>
      </Link>

      <div className="relative flex flex-1 flex-col items-center">
        <span className="spine-hairline" aria-hidden="true" />
        <div className="relative z-10 flex w-full flex-col">
          {circuits.map((circuit) => (
            <button
              key={circuit.key}
              type="button"
              onClick={circuit.onAction}
              className="group m3-state flex w-full flex-col items-center gap-1.5 px-1 py-3 text-center text-on-surface-variant focus-visible:outline-primary"
              aria-label={`${circuit.name}: ${circuit.state}. ${circuit.action}`}
            >
              <span
                className={`status-node rounded-full ${
                  circuit.node === "error"
                    ? "text-error"
                    : circuit.node === "on"
                      ? "text-primary"
                      : "text-on-surface-variant"
                }`}
              >
                <StateGlyph state={circuit.node} />
              </span>
              <span className="text-label-small text-on-surface">
                {circuit.state}
              </span>
              <span className="hidden text-label-small text-on-surface-variant xl:block">
                {circuit.name}
              </span>
              <span className="sr-only">{circuit.action}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="mt-auto flex flex-col items-center border-t border-outline-variant py-3">
        <Link
          href="/app/settings"
          className="m3-state flex w-full flex-col items-center gap-1 px-1 py-2 text-on-surface-variant focus-visible:outline-primary"
          aria-label={`Account settings for ${user?.username ?? "this account"}`}
        >
          <span
            className={`grid h-8 w-14 place-items-center rounded-full transition-[background-color,color] duration-[var(--md-sys-motion-duration-medium2)] ease-[var(--md-sys-motion-easing-emphasized)] ${
              pathname === "/app/settings"
                ? "bg-secondary-container text-on-secondary-container"
                : ""
            }`}
          >
            <span className="grid h-7 w-7 place-items-center rounded-full bg-primary-container text-label-medium text-on-primary-container">
              {initials(user?.username ?? "?")}
            </span>
          </span>
          <span className={`hidden max-w-full truncate text-label-small xl:block ${pathname === "/app/settings" ? "text-on-surface" : "text-on-surface-variant"}`}>
            {user?.username ?? "Account"}
          </span>
          <SettingsIcon className="h-4 w-4 xl:hidden" />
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
    <header className="flex min-h-16 shrink-0 items-center justify-between gap-3 border-b border-outline-variant bg-surface px-3 pt-[env(safe-area-inset-top)] md:hidden">
      <Link
        href="/app"
        className="text-title-large text-on-surface"
        aria-label="ppipac workspace"
      >
        ppipac
      </Link>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onOpenStatus}
          className="flex min-h-12 items-center gap-2 rounded-full px-3 text-label-large text-on-surface-variant hover:text-on-surface"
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
          className="grid h-12 w-12 place-items-center rounded-full text-on-surface-variant hover:text-on-surface"
          aria-label="Saved messages"
        >
          <StarIcon className="h-5 w-5" />
        </Link>
        <Link
          href="/app/rules"
          className="grid h-12 w-12 place-items-center rounded-full text-on-surface-variant hover:text-on-surface"
          aria-label="Automation rules"
        >
          <RulesIcon className="h-5 w-5" />
        </Link>
        <Link
          href="/app/sources"
          className="grid h-12 w-12 place-items-center rounded-full text-on-surface-variant hover:text-on-surface"
          aria-label="Sources and accounts"
        >
          <BridgeIcon className="h-5 w-5" />
        </Link>
        <Link
          href="/app/settings"
          className="grid h-12 w-12 place-items-center rounded-full text-on-surface-variant hover:text-on-surface"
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
      sheet
    >
      <div className="divide-y divide-outline-variant">
        {circuits.map((circuit) => (
          <div key={circuit.key} className="flex items-center gap-3 py-3">
            <span
              className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${
                circuit.node === "error" ? "bg-error-container text-on-error-container" : "bg-secondary-container text-on-secondary-container"
              }`}
            >
              {circuit.icon}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-title-small text-on-surface">{circuit.name}</p>
              <p className="text-body-small text-on-surface-variant">
                {circuit.state} · {circuit.action}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                circuit.onAction();
                onClose();
              }}
              className="min-h-10 shrink-0 rounded-full border border-outline px-4 text-label-large text-primary max-md:min-h-12"
            >
              {circuit.action}
            </button>
          </div>
        ))}
      </div>

      <div className="mt-5 border-t border-outline-variant pt-4">
        <p className="text-body-small text-on-surface-variant">Signed in as {user?.username ?? "unknown"}</p>
        <Link
          href="/app/settings"
          onClick={onClose}
          className="m3-state mt-1 inline-flex min-h-8 items-center rounded-full px-1 text-title-small text-primary underline underline-offset-4"
        >
          Account settings
        </Link>
      </div>
    </Modal>
  );
}
