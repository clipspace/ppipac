"use client";

import { SyncIcon, WifiOffIcon } from "@/components/ui/icons";
import { useI18n } from "@/lib/i18n";
import { outboxBannerVisible, type OutboxEntry } from "@/lib/outbox";
import type { RealtimeConnection } from "@/lib/ws";

export interface OfflineBannerOutbox {
  queued: number;
  paused: number;
  failed: number;
  retrying: boolean;
  stalled: number;
  stuckChat?: string | null;
  reason?: string | null;
}

export interface OfflineBannerProps {
  online: boolean;
  connection?: RealtimeConnection;
  outbox: OfflineBannerOutbox;
  lastContactAt?: number | null;
  locked?: boolean;
  checking?: boolean;
  /**
   * The workspace shell already paints the offline line on narrow/global
   * chrome; set this so only the online queue/reconnect states render here.
   */
  onlineOnly?: boolean;
  onSendNow?: () => void;
  onRetry?: () => void;
  onUnlock?: () => void;
  className?: string;
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

function formatSyncStamp(timestamp: number | null | undefined, now: number): string | null {
  if (timestamp === null || timestamp === undefined || !Number.isFinite(timestamp)) {
    return null;
  }
  const then = new Date(timestamp);
  if (Number.isNaN(then.getTime())) return null;
  const clock = `${pad2(then.getHours())}:${pad2(then.getMinutes())}`;
  const reference = new Date(now);
  const sameDay =
    then.getFullYear() === reference.getFullYear() &&
    then.getMonth() === reference.getMonth() &&
    then.getDate() === reference.getDate();
  if (sameDay) return clock;
  return `${then.getDate()} ${then.toLocaleString("en", { month: "short" })} ${clock}`;
}

/**
 * The queued/stalled chat label and reason shown in the mobile banner, derived
 * from the oldest blocked entry so the copy names the actual conversation.
 */
export function outboxBannerDetail(
  entries: readonly OutboxEntry[],
  nowMs: number,
): { stuckChatId: string | null; reason: string | null } {
  const blocked = entries
    .filter(
      (entry) =>
        entry.status === "queued" &&
        !entry.paused &&
        Number.isFinite(Date.parse(entry.created_at)),
    )
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    .find((entry) => nowMs - Date.parse(entry.created_at) > 0);
  if (!blocked) return { stuckChatId: null, reason: null };
  return {
    stuckChatId: blocked.chat_id,
    reason: blocked.last_error
      ? blocked.last_error
      : null,
  };
}

/**
 * One calm line for offline, locked or queued sends — the web counterpart of
 * the mobile OfflineBanner. A healthy online queue stays silent.
 */
export function OfflineBanner({
  online,
  connection,
  outbox,
  lastContactAt = null,
  locked = false,
  checking = false,
  onlineOnly = false,
  onSendNow,
  onRetry,
  onUnlock,
  className = "",
}: OfflineBannerProps) {
  const { t } = useI18n();
  const offline = !online;
  const showOutbox = outboxBannerVisible(outbox, online);
  const reconnecting = online && connection === "reconnecting";

  if (onlineOnly && offline) return null;
  if (!showOutbox && !reconnecting) return null;

  const stamp = formatSyncStamp(lastContactAt, Date.now());
  const offlineLine = stamp
    ? t("offline.bannerSynced", { stamp })
    : t("offline.bannerNoSync");

  const queueLabel = (count: number, mood: "queued" | "retrying" | "locked") => {
    if (mood === "locked") {
      return t(count === 1 ? "offline.outboxLockedOne" : "offline.outboxLockedOther", {
        count,
      });
    }
    if (mood === "retrying") {
      return t(
        count === 1 ? "offline.outboxRetryingOne" : "offline.outboxRetryingOther",
        { count },
      );
    }
    return t(count === 1 ? "offline.outboxQueuedOne" : "offline.outboxQueuedOther", {
      count,
    });
  };

  const stalledQueued = outbox.queued > 0 && outbox.stalled > 0;
  const stuckDetail = [
    outbox.stuckChat ? `in ${outbox.stuckChat}` : null,
    outbox.reason ? outbox.reason : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const waiting = outbox.queued + outbox.paused + outbox.failed;

  let message: string;
  let action: { label: string; onClick?: () => void } | null = null;
  let icon: "offline" | "sync" | null = null;

  if (offline) {
    icon = "offline";
    const detail =
      outbox.paused > 0
        ? queueLabel(outbox.paused, "locked")
        : outbox.queued > 0
          ? queueLabel(outbox.queued, "queued")
          : null;
    message = detail ? `${offlineLine} · ${detail}` : offlineLine;
    if (outbox.paused > 0 && onUnlock) {
      action = { label: t("common.retry"), onClick: onUnlock };
    } else if (outbox.queued > 0 && onSendNow) {
      action = {
        label: checking ? t("offline.checking") : t("offline.outboxSendNow"),
        onClick: onSendNow,
      };
    }
  } else if (locked && outbox.paused > 0) {
    message = `${queueLabel(outbox.paused, "locked")}. Unlock or sign in, then try again.`;
    if (onUnlock) action = { label: t("common.retry"), onClick: onUnlock };
  } else if (stalledQueued) {
    if (outbox.retrying) {
      message = `Sending queued messages… (${outbox.queued} left)`;
    } else {
      message = queueLabel(outbox.queued, "queued");
      if (stuckDetail) message = `${message} (${stuckDetail})`;
    }
    if (onSendNow) {
      action = {
        label: checking ? t("offline.checking") : t("offline.outboxSendNow"),
        onClick: onSendNow,
      };
    }
  } else if (outbox.paused > 0) {
    message = `${queueLabel(outbox.paused, "locked")}. Unlock or sign in, then try again.`;
    if (onUnlock) action = { label: t("common.retry"), onClick: onUnlock };
  } else if (outbox.failed > 0) {
    message = `${outbox.failed} failed ${outbox.failed === 1 ? "message" : "messages"}. Retry from the conversation.`;
    if (onRetry) action = { label: t("common.retry"), onClick: onRetry };
  } else {
    message = t("status.stateReconnecting");
    icon = "sync";
  }

  const isOnlyReconnecting = !showOutbox && reconnecting;

  return (
    <div
      role="status"
      aria-live="polite"
      data-offline-banner={isOnlyReconnecting ? "reconnecting" : offline ? "offline" : "outbox"}
      className={`flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-rule px-4 py-2 text-meta leading-[18px] ${
        isOnlyReconnecting ? "bg-paper text-moss" : "bg-paper-sunk text-ink"
      } ${className}`}
    >
      {icon === "offline" ? (
        <WifiOffIcon className="h-4 w-4 shrink-0 text-moss" />
      ) : icon === "sync" ? (
        <SyncIcon className="h-4 w-4 shrink-0 motion-safe:animate-spin" />
      ) : null}
      <span className="min-w-0 flex-1 basis-56">
        {message}
        {online && reconnecting && !isOnlyReconnecting ? (
          <span className="text-moss"> · {t("status.stateReconnecting")}</span>
        ) : null}
        {online && outbox.paused > 0 && outbox.queued > 0 && stalledQueued ? (
          <span className="text-moss">
            {" "}
            · {queueLabel(outbox.paused, "locked")}
          </span>
        ) : null}
        {online && stalledQueued && outbox.failed > 0 ? (
          <span className="text-moss">
            {" "}
            · {outbox.failed} failed
          </span>
        ) : null}
      </span>
      {action ? (
        <button
          type="button"
          onClick={action.onClick}
          disabled={checking}
          className="inline-flex min-h-11 shrink-0 items-center rounded-control px-2 text-meta font-medium text-signal underline decoration-edge underline-offset-4 transition-colors hover:decoration-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:cursor-not-allowed disabled:opacity-50"
        >
          {action.label}
        </button>
      ) : null}
      {!isOnlyReconnecting && waiting > 0 && outbox.stuckChat && !stuckDetail ? (
        <span className="sr-only">{`in ${outbox.stuckChat}`}</span>
      ) : null}
    </div>
  );
}
