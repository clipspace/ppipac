"use client";

import { ConnectionGlyph } from "@/components/connection-state";
import { useAuth } from "@/components/providers";
import { useRealtime } from "@/components/realtime-provider";
import { RetryIcon, WifiOffIcon } from "@/components/ui/icons";
import { useI18n } from "@/lib/i18n";

/**
 * Calm status strip for socket/bridge reconnects and lost connectivity. It is
 * quiet by design: mobile shows a subtle "Reconnecting…" rather than an alarm,
 * and sends/outbox stay usable while either side catches up.
 */
export function ConnectionBanner({ className = "" }: { className?: string }) {
  const { locked } = useAuth();
  const { online, reconnecting, bridgeReconnecting, retryNow } = useRealtime();
  const { t } = useI18n();

  if (locked) return null;
  if (online && !reconnecting && !bridgeReconnecting) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-rule bg-paper-sunk px-4 py-2 text-meta leading-[18px] text-ink sm:px-5 ${className}`}
    >
      {!online ? (
        <WifiOffIcon className="h-4 w-4 shrink-0 text-moss" />
      ) : (
        <span className="shrink-0 text-moss">
          <ConnectionGlyph status="reconnecting" />
        </span>
      )}
      <span className="min-w-0 flex-1 basis-48">
        {!online
          ? t("status.stateOffline")
          : bridgeReconnecting
            ? t("chat.whatsappReconnecting")
            : t("status.stateReconnecting")}
      </span>
      {online && reconnecting ? (
        <button
          type="button"
          onClick={retryNow}
          className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-control px-2 text-meta font-medium text-moss transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
        >
          <RetryIcon className="h-4 w-4" />
          {t("common.retry")}
        </button>
      ) : null}
    </div>
  );
}
