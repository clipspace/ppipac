"use client";

import { useEffect, useState } from "react";

import { DriveRestoreDialog } from "@/components/drive-restore-dialog";
import { useDriveRestore } from "@/components/drive-restore-provider";
import { Button } from "@/components/ui/button";
import { AlertIcon, CheckIcon, RetryIcon } from "@/components/ui/icons";
import { useToast } from "@/components/ui/toast";
import { api, apiErrorCode } from "@/lib/api";
import { driveIntlLocale, formatDriveCount } from "@/lib/drive-media";
import {
  canStopRestore,
  formatBackupDate,
  restoreChangedNothing,
  restoreErrorKey,
  restoreMessage,
  restorePercent,
  restoreProgressText,
  restoreRetryTime,
  shouldOfferRestore,
  shouldShowRestore,
  type RestoreStatus,
} from "@/lib/drive-restore";
import { useI18n } from "@/lib/i18n";

/** What brought the person here: a wish to restore, or just a new connection. */
export type RestoreOffer = "wanted" | "connected" | null;

/** Restoring in the Drive settings: the way in, and how it is going. */
export function DriveRestoreSection({
  connected,
  locked,
  connectBusy,
  offer,
  onOfferDone,
  onReconnect,
}: {
  connected: boolean;
  locked: boolean;
  connectBusy: boolean;
  offer: RestoreOffer;
  onOfferDone: () => void;
  onReconnect: () => void;
}) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const { supported, restore, act, refresh, watch } = useDriveRestore();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => watch(), [watch]);

  const active = restore?.active === true;
  // A running restore ends the choice, also when another tab started it.
  useEffect(() => {
    if (active) setOpen(false);
  }, [active]);
  const ready = supported === true && connected && !locked && !active;
  useEffect(() => {
    if (!ready || !offer) return;
    if (offer === "wanted") {
      setOpen(true);
      onOfferDone();
      return;
    }
    // A new connection on an empty account: most likely a new installation.
    const controller = new AbortController();
    api
      .driveRestoreBackups(controller.signal)
      .then((list) => {
        if (!controller.signal.aborted && shouldOfferRestore(list)) setOpen(true);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!controller.signal.aborted) onOfferDone();
      });
    return () => controller.abort();
  }, [offer, onOfferDone, ready]);

  if (!supported) return null;
  const shown = shouldShowRestore(restore, new Date()) ? restore : null;
  if (!connected && !shown) return null;

  async function run(action: "cancel" | "retry") {
    setBusy(true);
    try {
      await act(action);
    } catch (cause) {
      const code = apiErrorCode(cause);
      // It ended meanwhile; the fresh status explains that by itself.
      if (code !== "restore_not_active") {
        pushToast({ message: t(restoreErrorKey(code)), tone: "error" });
      }
      void refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="yord-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1.5">
          <p className="text-sm font-medium text-ink">
            {t("settings.backupDrive.restore.title")}
          </p>
          <p className="max-w-[52ch] text-sm leading-5 text-moss">
            {t(
              locked && !active
                ? "settings.backupDrive.restore.unlockFirst"
                : "settings.backupDrive.restore.hint",
            )}
          </p>
        </div>
        {active || !connected ? null : (
          <Button
            variant="secondary"
            onClick={() => setOpen(true)}
            disabled={locked}
            className="max-sm:w-full"
          >
            {t("settings.backupDrive.restore.choose")}
          </Button>
        )}
      </div>
      {shown ? (
        <DriveRestoreProgress
          restore={shown}
          busy={busy}
          connectBusy={connectBusy}
          onStop={() => void run("cancel")}
          onRetry={() => void run("retry")}
          onReconnect={onReconnect}
        />
      ) : null}
      <DriveRestoreDialog open={open && ready} onClose={() => setOpen(false)} />
    </div>
  );
}

export function DriveRestoreProgress({
  restore,
  busy,
  connectBusy,
  onStop,
  onRetry,
  onReconnect,
}: {
  restore: RestoreStatus;
  busy: boolean;
  connectBusy: boolean;
  onStop: () => void;
  onRetry: () => void;
  onReconnect: () => void;
}) {
  const { t, locale } = useI18n();
  const message = restoreMessage(restore);
  const percent = restorePercent(restore);
  const progress = restoreProgressText(restore, locale, t);
  const nextTry = restoreRetryTime(restore, new Date(), locale);
  const messagesDone = restore.messages_restored_at !== null;
  const { files } = restore;
  const details = [
    files.missing > 0
      ? t("settings.backupDrive.restore.filesMissing", {
          count: formatDriveCount(files.missing, locale),
        })
      : null,
    files.damaged > 0
      ? t("settings.backupDrive.restore.filesDamaged", {
          count: formatDriveCount(files.damaged, locale),
        })
      : null,
    messagesDone && files.never_backed_up > 0
      ? t("settings.backupDrive.restore.neverBackedUp", {
          count: formatDriveCount(files.never_backed_up, locale),
        })
      : null,
    restore.previous_copy_until
      ? t("settings.backupDrive.restore.previousCopy", {
          date: new Date(restore.previous_copy_until).toLocaleDateString(
            driveIntlLocale(locale),
          ),
        })
      : null,
    messagesDone ? t("settings.backupDrive.restore.notRestored") : null,
  ].filter((line): line is string => line !== null);

  return (
    <div className="mt-4 space-y-3 border-t border-rule pt-4">
      {restore.backup_created_at ? (
        <p className="text-sm leading-5 text-moss">
          {formatBackupDate(restore.backup_created_at, locale)}
        </p>
      ) : null}
      {restore.active || messagesDone ? (
        <ol className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          <RestoreStepLabel
            label={t("settings.backupDrive.restore.step.messages")}
            state={messagesDone ? "done" : "now"}
          />
          <RestoreStepLabel
            label={t("settings.backupDrive.restore.step.files")}
            state={
              restore.state === "done" && files.failed === 0
                ? "done"
                : messagesDone
                  ? "now"
                  : "next"
            }
          />
        </ol>
      ) : null}

      {messagesDone ? (
        <p className="text-sm leading-5 text-moss tabular-nums">
          {t("settings.backupDrive.restore.messagesDone", {
            count: formatDriveCount(restore.messages, locale),
          })}
        </p>
      ) : null}

      {progress && (restore.active || messagesDone) ? (
        <div>
          <p className="text-base leading-6 text-ink tabular-nums">{progress}</p>
          <div
            role="progressbar"
            aria-label={t(
              messagesDone
                ? "settings.backupDrive.restore.step.files"
                : "settings.backupDrive.restore.step.messages",
            )}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent ?? 0}
            aria-valuetext={progress}
            className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-rule"
          >
            <div
              className="h-full rounded-full bg-signal transition-[width] motion-reduce:transition-none"
              style={{ width: `${percent ?? 0}%` }}
            />
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="status"
          aria-live="polite"
          className={`yord-notice flex min-w-0 flex-1 items-start gap-2 ${
            message.tone === "warn"
              ? "yord-notice-warn"
              : "yord-notice-plain"
          }`}
        >
          {message.tone === "warn" ? (
            <AlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-signal" />
          ) : null}
          <span>
            {[
              t(message.key),
              restoreChangedNothing(restore)
                ? t("settings.backupDrive.restore.failed.unchanged")
                : null,
              nextTry
                ? t("settings.backupDrive.media.nextTry", { time: nextTry })
                : null,
              restore.active && restore.state === "running"
                ? t(
                    messagesDone
                      ? "settings.backupDrive.restore.useApp"
                      : "settings.backupDrive.restore.keepOpen",
                  )
                : null,
            ]
              .filter(Boolean)
              .join(" ")}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
          {message.action === "reconnect" ? (
            <Button
              variant="primary"
              size="sm"
              onClick={onReconnect}
              disabled={connectBusy}
              className="max-sm:flex-1"
            >
              {t(
                connectBusy
                  ? "settings.backupDrive.connecting"
                  : "settings.backupDrive.reconnect",
              )}
            </Button>
          ) : message.action === "retry" ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={onRetry}
              disabled={busy}
              className="max-sm:flex-1"
            >
              <RetryIcon className="h-4 w-4" />
              {t(
                restore.state === "cancelled"
                  ? "settings.backupDrive.restore.continue"
                  : "common.tryAgain",
              )}
            </Button>
          ) : null}
          {canStopRestore(restore) ? (
            <Button
              variant="quiet"
              size="sm"
              onClick={onStop}
              disabled={busy}
              className="max-sm:flex-1"
            >
              {t("settings.backupDrive.restore.stop")}
            </Button>
          ) : null}
        </div>
      </div>

      {details.length > 0 ? (
        <ul className="space-y-1 text-sm leading-5 text-moss">
          {details.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function RestoreStepLabel({
  label,
  state,
}: {
  label: string;
  state: "done" | "now" | "next";
}) {
  return (
    <li
      aria-current={state === "now" ? "step" : undefined}
      className={`inline-flex items-center gap-1.5 ${
        state === "next" ? "text-moss" : "font-medium text-ink"
      }`}
    >
      {state === "done" ? (
        <CheckIcon className="h-4 w-4 text-signal" />
      ) : (
        <span
          aria-hidden="true"
          className={`h-2 w-2 rounded-full ${
            state === "now" ? "bg-signal" : "bg-rule"
          }`}
        />
      )}
      {label}
    </li>
  );
}
