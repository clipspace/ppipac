"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import { useAuth } from "@/components/providers";
import { useRealtime } from "@/components/realtime-provider";
import { MobileBar, StatusSheet, StatusSpine } from "@/components/status-spine";
import { WifiOffIcon } from "@/components/ui/icons";
import { WhatsAppPanel } from "@/components/whatsapp-panel";
import { ApiError, api } from "@/lib/api";

interface ControlRoomValue {
  openWhatsApp: () => void;
}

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

  const [whatsappOpen, setWhatsappOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [online, setOnline] = useState(true);

  const openWhatsApp = useCallback(() => setWhatsappOpen(true), []);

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

  const contextValue = useMemo(() => ({ openWhatsApp }), [openWhatsApp]);

  return (
    <ControlRoomContext.Provider value={contextValue}>
      <div className="app-shell">
        <StatusSpine onLock={handleLock} onOpenWhatsApp={openWhatsApp} />

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <MobileBar
            onOpenStatus={() => setStatusOpen(true)}
            onOpenWhatsApp={openWhatsApp}
          />

          {!online ? (
            <div className="flex shrink-0 items-center gap-2 border-b border-rule bg-paper-sunk px-4 py-2 text-xs text-ink">
              <WifiOffIcon className="h-4 w-4 shrink-0" />
              <span>
                You are offline. New messages and media will fail until the
                connection returns.
              </span>
            </div>
          ) : null}

          <main id="main" tabIndex={-1} className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {children}
          </main>
        </div>

        <WhatsAppPanel open={whatsappOpen} onClose={() => setWhatsappOpen(false)} />

        <StatusSheet
          open={statusOpen}
          onClose={() => setStatusOpen(false)}
          onLock={handleLock}
          onOpenWhatsApp={openWhatsApp}
        />
      </div>
    </ControlRoomContext.Provider>
  );
}
