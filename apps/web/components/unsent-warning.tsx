"use client";

import { WifiOffIcon } from "@/components/ui/icons";
import { useI18n } from "@/lib/i18n";
import { outboxBannerVisible } from "@/lib/outbox";
import { unsentMessageCount } from "@/lib/outbox-store";

/** Inside a sign-out dialog: what would be lost, including other tabs' messages. */
export function UnsentWarning({ userId }: { userId: string | undefined }) {
  const { t } = useI18n();
  const count = userId ? unsentMessageCount(userId) : 0;
  if (count === 0) return null;
  return (
    <p
      role="alert"
      className="yord-notice yord-notice-danger mb-3 text-meta leading-[18px]"
    >
      {t("auth.unsentLost", { count })}
    </p>
  );
}

export interface UnsentBannerStatus {
  queued: number;
  paused: number;
  failed: number;
  retrying: boolean;
  stalled: number;
  /** Legacy detail labels; ignored so online copy stays quiet and concise. */
  stuckChat?: string | null;
  reason?: string | null;
}

function failedLabel(count: number): string {
  return `${count} failed ${count === 1 ? "message" : "messages"}`;
}

/**
 * Concise queue/send strip in the YORD in-app banner language. A normal online
 * send stays quiet; offline, locked, failed and stalled (>12 s) queues surface
 * one line with a 44 px "Send now" action for stalled/failed rows.
 */
export function UnsentBanner({
  status,
  online,
  onSendNow,
  className = "",
}: {
  status: UnsentBannerStatus;
  online: boolean;
  onSendNow?: () => void;
  className?: string;
}) {
  const { t } = useI18n();
  if (!outboxBannerVisible(status, online)) return null;

  const stalledQueued = status.queued > 0 && status.stalled > 0;
  const labels: string[] = [];
  if (!online) {
    labels.push(t("status.stateOffline"));
    if (status.queued > 0) {
      labels.push(
        t(
          status.queued === 1
            ? "offline.outboxQueuedOne"
            : "offline.outboxQueuedOther",
          { count: status.queued },
        ),
      );
    }
  } else if (stalledQueued) {
    labels.push(
      t(
        status.queued === 1
          ? "offline.outboxRetryingOne"
          : "offline.outboxRetryingOther",
        { count: status.queued },
      ),
    );
  }
  if (status.paused > 0) {
    labels.push(
      t(
        status.paused === 1
          ? "offline.outboxLockedOne"
          : "offline.outboxLockedOther",
        { count: status.paused },
      ),
    );
  }
  if (status.failed > 0) labels.push(failedLabel(status.failed));

  const actionable =
    online &&
    Boolean(onSendNow) &&
    (stalledQueued || status.paused > 0 || status.failed > 0);
  const actionLabel =
    stalledQueued || status.failed > 0
      ? t("offline.outboxSendNow")
      : t("common.tryAgain");

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-rule bg-paper-sunk px-4 py-2 text-meta leading-[18px] text-ink sm:px-5 ${className}`}
    >
      {!online ? (
        <WifiOffIcon className="h-4 w-4 shrink-0 text-moss" />
      ) : null}
      <span className="min-w-0 flex-1 basis-56">{labels.join(" · ")}</span>
      {actionable ? (
        <button
          type="button"
          onClick={onSendNow}
          aria-busy={status.retrying || undefined}
          className="inline-flex min-h-11 shrink-0 items-center rounded-control px-2 text-meta font-medium text-signal underline decoration-edge underline-offset-4 transition-colors hover:decoration-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
        >
          {actionLabel}
        </button>
      ) : null}
    </div>
  );
}
