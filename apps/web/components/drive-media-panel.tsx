"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { AlertIcon, RetryIcon } from "@/components/ui/icons";
import { api } from "@/lib/api";
import { formatDriveBackupTime } from "@/lib/drive-backup";
import {
  driveFileErrorKey,
  driveIntlLocale,
  driveMediaControl,
  driveMediaMessage,
  driveMediaPercent,
  driveProgressText,
  formatDriveCount,
  formatDriveRetryTime,
  formatDriveSize,
  type DriveFileError,
  type DriveMediaProgress,
} from "@/lib/drive-media";
import { useI18n } from "@/lib/i18n/provider";

export type DriveMediaAction = "pause" | "resume" | "retry";

interface DriveMediaPanelProps {
  media: DriveMediaProgress;
  disabled: boolean;
  connectBusy: boolean;
  onAction: (action: DriveMediaAction) => void;
  onReconnect: () => void;
}

/** File backup progress, the reason it stopped, and what to do about it. */
export function DriveMediaPanel({
  media,
  disabled,
  connectBusy,
  onAction,
  onReconnect,
}: DriveMediaPanelProps) {
  const { t, locale } = useI18n();
  const message = driveMediaMessage(media);
  if (!message) return null;

  const control = driveMediaControl(media);
  const percent = driveMediaPercent(media);
  const progressText = driveProgressText(media, locale, t);
  const nextTry = formatDriveRetryTime(media, new Date(), locale);

  return (
    <div className="mt-4 space-y-3">
      {media.total_files > 0 ? (
        <div className="space-y-2">
          <p className="yord-body tabular-nums">{progressText}</p>
          <div
            role="progressbar"
            aria-label={t("settings.backupDrive.media.progressLabel")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-valuetext={progressText}
            className="h-1.5 w-full overflow-hidden rounded-full bg-rule"
          >
            <div
              className="h-full rounded-full bg-signal transition-[width] motion-reduce:transition-none"
              style={{ width: `${percent}%` }}
            />
          </div>
        </div>
      ) : null}

      <div className="space-y-2">
        <p
          role="status"
          className={`yord-notice flex items-start gap-2 ${
            message.tone === "warn"
              ? "yord-notice-warn text-ink"
              : "yord-notice-plain"
          }`}
        >
          {message.tone === "warn" ? (
            <AlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-signal" />
          ) : null}
          <span>
            {t(message.key)}
            {nextTry
              ? ` ${t("settings.backupDrive.media.nextTry", { time: nextTry })}`
              : null}
          </span>
        </p>
        {message.action === "reconnect" ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              size="sm"
              onClick={onReconnect}
              disabled={connectBusy}
            >
              {connectBusy
                ? t("settings.backupDrive.connecting")
                : t("settings.backupDrive.reconnect")}
            </Button>
          </div>
        ) : message.action === "retry" ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onAction("retry")}
              disabled={disabled}
            >
              <RetryIcon className="h-4 w-4" />
              {t("common.tryAgain")}
            </Button>
          </div>
        ) : control ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onAction(control)}
              disabled={disabled}
            >
              {t(
                control === "pause"
                  ? "settings.backupDrive.media.pause"
                  : "settings.backupDrive.media.resume",
              )}
            </Button>
          </div>
        ) : null}
      </div>

      {media.failed_files > 0 ? (
        <DriveFailedFiles
          failed={media.failed_files}
          disabled={disabled}
          onRetry={
            message.action === null ? () => onAction("retry") : undefined
          }
        />
      ) : null}
    </div>
  );
}

function DriveFailedFiles({
  failed,
  disabled,
  onRetry,
}: {
  failed: number;
  disabled: boolean;
  /** Absent while the state message already offers the useful action. */
  onRetry?: () => void;
}) {
  const { t, locale } = useI18n();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [errors, setErrors] = useState<DriveFileError[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const requestRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoadFailed(false);
    try {
      const next = await api.driveMediaErrors(controller.signal);
      if (!controller.signal.aborted) setErrors(next);
    } catch {
      if (!controller.signal.aborted) setLoadFailed(true);
    }
  }, []);

  // Reload an open list when the number of failed files changes.
  useEffect(() => {
    if (open) void load();
    return () => requestRef.current?.abort();
  }, [failed, load, open]);

  const now = new Date();
  return (
    <div className="border-t border-rule pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-meta font-medium text-danger">
          {t("settings.backupDrive.media.failed", {
            count: formatDriveCount(failed, locale),
          })}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="quiet"
            size="sm"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            onClick={() => setOpen((value) => !value)}
          >
            {t(
              open
                ? "settings.backupDrive.media.failedHide"
                : "settings.backupDrive.media.failedShow",
            )}
          </Button>
          {onRetry ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={onRetry}
              disabled={disabled}
            >
              <RetryIcon className="h-4 w-4" />
              {t("common.tryAgain")}
            </Button>
          ) : null}
        </div>
      </div>
      {open ? (
        <div id={listId} className="mt-2">
          {loadFailed ? (
            <p
              role="alert"
              className="yord-notice yord-notice-danger text-meta leading-5"
            >
              {t("settings.backupDrive.media.failedLoadError")}{" "}
              <button
                type="button"
                onClick={() => void load()}
                className="rounded-compact font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
              >
                {t("common.tryAgain")}
              </button>
            </p>
          ) : errors === null ? (
            <div className="space-y-2" aria-busy="true">
              <div className="skeleton h-3 w-2/3 rounded-full" />
              <div className="skeleton h-3 w-1/2 rounded-full" />
            </div>
          ) : (
            <ul className="max-h-64 divide-y divide-rule overflow-y-auto">
              {errors.map((entry) => (
                <li
                  key={entry.media_id}
                  className="space-y-0.5 py-2 first:pt-0 last:pb-0"
                >
                  <p className="text-ui leading-5 text-ink">
                    {t(driveFileErrorKey(entry.code))}
                  </p>
                  <p className="yord-meta">
                    {[
                      formatDriveSize(entry.size, locale),
                      formatDriveBackupTime(
                        entry.at,
                        now,
                        driveIntlLocale(locale),
                      ),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
