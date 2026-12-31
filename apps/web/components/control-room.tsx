"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";

import { useAuth } from "@/components/providers";
import { useRealtime } from "@/components/realtime-provider";
import { ServerBackupGate } from "@/components/server-backup-actions";
import { ServerBackupProvider } from "@/components/server-backup-provider";
import { GenZModeRuntime } from "@/components/settings-gen-z";
import { ShellDock } from "@/components/shell-dock";
import { MobileBar, StatusSheet, StatusSpine } from "@/components/status-spine";
import { WifiOffIcon } from "@/components/ui/icons";
import { WhatsAppPanel } from "@/components/whatsapp-panel";
import { ApiError, api } from "@/lib/api";
import { outboxBannerVisible } from "@/lib/outbox";

export interface OutboxBannerStatus {
  queued: number;
  paused: number;
  failed: number;
  retrying: boolean;
  stalled: number;
  /** Optional stuck-chat/reason labels supplied by newer callers. */
  stuckChat?: string | null;
  reason?: string | null;
}

interface ControlRoomValue {
  openWhatsApp: () => void;
  setOutboxStatus: (status: OutboxBannerStatus) => void;
  registerOutboxFlush: (handler: (() => void) | null) => void;
}

const EMPTY_OUTBOX_STATUS: OutboxBannerStatus = {
  queued: 0,
  paused: 0,
  failed: 0,
  retrying: false,
  stalled: 0,
};

const ControlRoomContext = createContext<ControlRoomValue | null>(null);

export function useControlRoom(): ControlRoomValue {
  const value = useContext(ControlRoomContext);
  if (!value) throw new Error("useControlRoom must be used inside ControlRoom");
  return value;
}

export function ControlRoom({ children }: { children: React.ReactNode }) {
  const { lock } = useAuth();
  const { readyCount, setBridgeStatus } = useRealtime();
  const router = useRouter();
  const pathname = usePathname() ?? "";

  // The workspace owns the dock on /app, and conversations own the bottom
  // edge. Every other top-level app route gets the same dock from here so
  // mobile navigation never disappears.
  const showShellDock =
    pathname !== "/app" &&
    pathname !== "/app/" &&
    pathname !== "/app/chat" &&
    !pathname.startsWith("/app/chat/");

  const [whatsappOpen, setWhatsappOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [online, setOnline] = useState(true);
  const [outboxStatus, setOutboxStatusState] = useState<OutboxBannerStatus>(
    EMPTY_OUTBOX_STATUS,
  );
  const outboxFlushRef = useRef<(() => void) | null>(null);

  const openWhatsApp = useCallback(() => setWhatsappOpen(true), []);
  const setOutboxStatus = useCallback((next: OutboxBannerStatus) => {
    setOutboxStatusState((current) =>
      current.queued === next.queued &&
      current.paused === next.paused &&
      current.failed === next.failed &&
      current.retrying === next.retrying &&
      current.stalled === next.stalled &&
      current.stuckChat === next.stuckChat &&
      current.reason === next.reason
        ? current
        : next,
    );
  }, []);
  const registerOutboxFlush = useCallback(
    (handler: (() => void) | null) => {
      outboxFlushRef.current = handler;
    },
    [],
  );

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const refreshBridge = useCallback(() => {
    api
      .whatsappStatus()
      .then((status) => setBridgeStatus(status))
      .catch((error: unknown) => {
        if (error instanceof ApiError && error.kind === "bridge_unavailable") {
          setBridgeStatus({
            state: "error",
            connected: false,
            phone_number: null,
            last_error: "The WhatsApp bridge is not reachable.",
            updated_at: new Date().toISOString(),
          });
        }
      });
  }, [setBridgeStatus]);

  useEffect(() => {
    refreshBridge();
  }, [refreshBridge, readyCount]);

  const handleLock = useCallback(async () => {
    await lock();
    router.push("/unlock");
  }, [lock, router]);

  const contextValue = useMemo(
    () => ({ openWhatsApp, setOutboxStatus, registerOutboxFlush }),
    [openWhatsApp, registerOutboxFlush, setOutboxStatus],
  );

  const showBanner = outboxBannerVisible(outboxStatus, online);
  const queuedLabel = `${outboxStatus.queued} queued ${
    outboxStatus.queued === 1 ? "message" : "messages"
  }`;
  const pausedLabel = `${outboxStatus.paused} paused ${
    outboxStatus.paused === 1 ? "message" : "messages"
  }`;
  const failedLabel = `${outboxStatus.failed} failed ${
    outboxStatus.failed === 1 ? "message" : "messages"
  }`;
  const stalledQueued = outboxStatus.queued > 0 && outboxStatus.stalled > 0;
  const canResume =
    online &&
    ((outboxStatus.queued > 0 && outboxStatus.stalled > 0) ||
      outboxStatus.paused > 0);
  const stuckDetail = [
    outboxStatus.stuckChat ? `in ${outboxStatus.stuckChat}` : null,
    outboxStatus.reason ? outboxStatus.reason : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <ControlRoomContext.Provider value={contextValue}>
      <ServerBackupProvider>
        <GenZModeRuntime />
        <div className="app-shell bg-paper text-ink">
          <StatusSpine onLock={handleLock} />

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <MobileBar onOpenStatus={() => setStatusOpen(true)} />

          {showBanner ? (
            <div
              role="status"
              aria-live="polite"
              className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-rule bg-paper-sunk px-4 py-2 text-meta leading-[18px] text-ink"
            >
              {!online ? (
                <WifiOffIcon className="h-4 w-4 shrink-0 text-moss" />
              ) : null}
              <span className="min-w-0 flex-1 basis-56">
                {!online ? (
                  outboxStatus.queued > 0
                    ? `You are offline. ${queuedLabel} will send when the connection returns.`
                    : "You are offline. New messages will be queued and sent when the connection returns."
                ) : stalledQueued ? (
                  outboxStatus.retrying
                    ? `Sending queued messages… (${outboxStatus.queued} left)`
                    : `${queuedLabel}${stuckDetail ? ` (${stuckDetail})` : ""}. ${
                        outboxStatus.queued === 1 ? "It" : "They"
                      } will send automatically.`
                ) : outboxStatus.paused > 0 ? (
                  `${pausedLabel}. Unlock or sign in, then try again.`
                ) : outboxStatus.failed > 0 ? (
                  `${failedLabel}. Retry from the conversation.`
                ) : (
                  ""
                )}
              </span>
              {outboxStatus.paused > 0 &&
              outboxStatus.queued > 0 &&
              (!online || stalledQueued) ? (
                <span className="text-moss">
                  · {pausedLabel} (unlock or sign in)
                </span>
              ) : null}
              {canResume ? (
                <button
                  type="button"
                  onClick={() => outboxFlushRef.current?.()}
                  className="inline-flex min-h-11 shrink-0 items-center rounded-control px-2 text-meta font-medium text-signal underline decoration-edge underline-offset-4 transition-colors hover:decoration-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
                >
                  {stalledQueued ? "Send now" : "Try again"}
                </button>
              ) : null}
              {online &&
              stalledQueued &&
              outboxStatus.failed > 0 ? (
                <span className="text-moss">· {failedLabel}</span>
              ) : null}
            </div>
          ) : null}

          <main id="main" tabIndex={-1} className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {children}
          </main>
          {showShellDock ? <ShellDock /> : null}
        </div>

        <WhatsAppPanel open={whatsappOpen} onClose={() => setWhatsappOpen(false)} />

        <StatusSheet
          open={statusOpen}
          onClose={() => setStatusOpen(false)}
          onLock={handleLock}
        />
        </div>
        <ServerBackupGate />
      </ServerBackupProvider>
    </ControlRoomContext.Provider>
  );
}
