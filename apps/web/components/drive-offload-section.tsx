"use client";

import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { AlertIcon, RetryIcon } from "@/components/ui/icons";
import { Switch } from "@/components/ui/switch";
import {
  formatDriveRetryTime,
  formatDriveSize,
  type DriveFetchBack,
  type DriveOffload,
} from "@/lib/drive-media";
import {
  canFetchBack,
  fetchBackEndKey,
  fetchBackMessage,
  fetchBackPercent,
  fetchBackProgressText,
  filesAndSize,
  offloadMessage,
  type OffloadMessage,
  type OnlyOnDrive,
} from "@/lib/drive-offload";
import { useI18n } from "@/lib/i18n";

interface OffloadHandlers {
  onReconnect: () => void;
  onResume: () => void;
  /** Files are neither here nor on Drive: the way out is to give them up. */
  onGiveUp: () => void;
}

/** The switch for old files that stay only on Drive, and how it is going. */
export function DriveOffloadSection({
  offload,
  disabled,
  connectBusy,
  onToggle,
  onFetchBack,
  onStop,
  ...handlers
}: OffloadHandlers & {
  offload: DriveOffload;
  disabled: boolean;
  connectBusy: boolean;
  onToggle: (on: boolean) => void;
  onFetchBack: () => void;
  onStop: () => void;
}) {
  const { t, locale } = useI18n();
  const titleId = useId();
  const hintId = useId();
  const [dialog, setDialog] = useState<"on" | "back" | null>(null);
  const days = offload.older_than_days;
  const back = offload.fetch_back;
  const message = back ? null : offloadMessage(offload);
  const amount = filesAndSize(offload.files, offload.bytes, locale);

  function toggle(on: boolean) {
    if (on) setDialog("on");
    else if (canFetchBack(offload)) setDialog("back");
    else onToggle(false);
  }

  return (
    <div className="border-t border-rule pt-4">
      <div className="yord-row min-h-14">
        <div className="yord-row-copy min-w-0">
          <p id={titleId} className="yord-row-title font-medium">
            {t("settings.backupDrive.offload.title")}
          </p>
          <p id={hintId} className="yord-row-subtitle mt-0.5">
            {t("settings.backupDrive.offload.hint", { days })}
          </p>
        </div>
        <Switch
          checked={offload.enabled}
          onCheckedChange={toggle}
          disabled={disabled || back !== null}
          labelledBy={titleId}
          describedBy={hintId}
        />
      </div>

      <div className="mt-3 space-y-3 empty:hidden">
        {offload.files > 0 && !back ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="yord-body tabular-nums">
              {t("settings.backupDrive.offload.summary", amount)}
            </p>
            {offload.enabled ? null : (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setDialog("back")}
                disabled={disabled}
              >
                {t("settings.backupDrive.offload.back.action")}
              </Button>
            )}
          </div>
        ) : null}
        {message ? (
          <OffloadLine
            message={message}
            text={t(message.key)}
            disabled={disabled}
            connectBusy={connectBusy}
            {...handlers}
          />
        ) : null}
        {back ? (
          <FetchBackProgress
            back={back}
            lostFiles={offload.lost_files}
            disabled={disabled}
            connectBusy={connectBusy}
            onStop={onStop}
            {...handlers}
          />
        ) : null}
        <DriveLostFiles offload={offload} />
      </div>

      <Modal
        open={dialog === "on"}
        onClose={() => setDialog(null)}
        title={t("settings.backupDrive.offload.confirm.title")}
        footer={
          <>
            <Button variant="quiet" onClick={() => setDialog(null)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setDialog(null);
                onToggle(true);
              }}
            >
              {t("settings.backupDrive.offload.confirm.action")}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="yord-body">{t("settings.backupDrive.offload.confirm.body", { days })}</p>
          <p className="yord-body">{t("settings.backupDrive.offload.confirm.open")}</p>
          <p className="yord-notice yord-notice-warn flex items-start gap-2 text-ui font-medium text-ink">
            <AlertIcon className="mt-0.5 h-5 w-5 shrink-0 text-signal" />
            <span>{t("settings.backupDrive.offload.confirm.risk")}</span>
          </p>
        </div>
      </Modal>

      <Modal
        open={dialog === "back"}
        onClose={() => setDialog(null)}
        title={t("settings.backupDrive.offload.back.title")}
        footer={
          <>
            <Button variant="quiet" onClick={() => setDialog(null)}>
              {t("common.cancel")}
            </Button>
            {offload.enabled ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setDialog(null);
                  onToggle(false);
                }}
              >
                {t("settings.backupDrive.offload.back.leave")}
              </Button>
            ) : null}
            <Button
              variant="primary"
              onClick={() => {
                setDialog(null);
                onFetchBack();
              }}
            >
              {t("settings.backupDrive.offload.back.action")}
            </Button>
          </>
        }
      >
        <p className="yord-body">
          {t("settings.backupDrive.offload.back.body", amount)}
        </p>
      </Modal>
    </div>
  );
}

function OffloadLine({
  message,
  text,
  disabled,
  connectBusy,
  onReconnect,
  onResume,
  onGiveUp,
}: OffloadHandlers & {
  message: OffloadMessage;
  text: string;
  disabled: boolean;
  connectBusy: boolean;
}) {
  const { t } = useI18n();
  return (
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
        <span>{text}</span>
      </p>
      {message.action === "reconnect" ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            size="sm"
            onClick={onReconnect}
            disabled={connectBusy}
          >
            {t(
              connectBusy
                ? "settings.backupDrive.connecting"
                : "settings.backupDrive.reconnect",
            )}
          </Button>
        </div>
      ) : message.action === "resume" ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={onResume}
            disabled={disabled}
          >
            <RetryIcon className="h-4 w-4" />
            {t("common.tryAgain")}
          </Button>
        </div>
      ) : message.action === "disconnect" ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="danger"
            size="sm"
            onClick={onGiveUp}
            disabled={disabled}
          >
            {t("settings.backupDrive.offload.disconnect.without")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function FetchBackProgress({
  back,
  lostFiles,
  disabled,
  connectBusy,
  onStop,
  ...handlers
}: OffloadHandlers & {
  back: DriveFetchBack;
  lostFiles: number;
  disabled: boolean;
  connectBusy: boolean;
  onStop: () => void;
}) {
  const { t, locale } = useI18n();
  const message = fetchBackMessage(back);
  const progress = fetchBackProgressText(back, locale, t);
  const percent = fetchBackPercent(back);
  const nextTry = formatDriveRetryTime(back, new Date(), locale);
  const endKey = fetchBackEndKey(back);
  const text = [
    t(message.key, filesAndSize(lostFiles, 0, locale)),
    back.reason === "server_disk_full"
      ? t("settings.backupDrive.offload.back.diskNumbers", {
          needed: formatDriveSize(back.needed_bytes, locale),
          free: formatDriveSize(back.free_bytes, locale),
        })
      : null,
    nextTry
      ? t("settings.backupDrive.media.nextTry", { time: nextTry })
      : null,
    endKey && back.state !== "blocked" ? t(endKey) : null,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="space-y-2">
      <div className="space-y-2">
        <p className="yord-body tabular-nums">{progress}</p>
        <div
          role="progressbar"
          aria-label={t("settings.backupDrive.offload.back.running")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={progress}
          className="h-1.5 w-full overflow-hidden rounded-full bg-rule"
        >
          <div
            className="h-full rounded-full bg-signal transition-[width] motion-reduce:transition-none"
            style={{ width: `${percent}%` }}
          />
        </div>
      </div>
      <OffloadLine
        message={message}
        text={text}
        disabled={disabled}
        connectBusy={connectBusy}
        {...handlers}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="quiet" size="sm" onClick={onStop} disabled={disabled}>
          {t("settings.backupDrive.restore.stop")}
        </Button>
      </div>
    </div>
  );
}

export function DriveLostFiles({ offload }: { offload: DriveOffload }) {
  const { t, locale } = useI18n();
  if (offload.lost_files === 0) return null;
  return (
    <p className="yord-notice yord-notice-danger flex items-start gap-2">
      <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
      <span>
        {t(
          "settings.backupDrive.offload.lost",
          filesAndSize(offload.lost_files, offload.lost_bytes, locale),
        )}
      </span>
    </p>
  );
}

/** Without a connection: which files wait for the same Google account. */
export function DriveUnlinkedFiles({ offload }: { offload: DriveOffload }) {
  const { t, locale } = useI18n();
  if (offload.files === 0 && offload.lost_files === 0) return null;
  return (
    <div className="mt-3 space-y-2">
      {offload.files > 0 ? (
        <p className="yord-notice yord-notice-warn flex items-start gap-2 text-ink">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-signal" />
          <span>
            {t(
              "settings.backupDrive.offload.unlinked",
              filesAndSize(offload.files, offload.bytes, locale),
            )}
          </span>
        </p>
      ) : null}
      <DriveLostFiles offload={offload} />
    </div>
  );
}

export interface OffloadDisconnect extends OnlyOnDrive {
  removeFiles: boolean;
}

/**
 * The server refused to disconnect, because files are only on Drive. Bringing
 * them back is the main way; giving them up takes a second, explicit step.
 */
export function DriveOffloadDisconnectDialog({
  pending,
  busy,
  onClose,
  onFetchBack,
  onDiscard,
}: {
  pending: OffloadDisconnect | null;
  busy: boolean;
  onClose: () => void;
  onFetchBack: () => void;
  onDiscard: () => void;
}) {
  const { t, locale } = useI18n();
  // Belongs to one refusal: the next one starts at the first step again.
  const [confirmed, setConfirmed] = useState<OffloadDisconnect | null>(null);
  if (!pending) return null;
  const amount = filesAndSize(pending.files, pending.bytes, locale);
  const giveUp = pending.lost || confirmed === pending;
  const cancel = (
    <Button variant="secondary" onClick={onClose} disabled={busy}>
      {t("common.cancel")}
    </Button>
  );
  return (
    <Modal
      open
      onClose={busy ? () => undefined : onClose}
      width="md"
      title={t(
        giveUp
          ? "settings.backupDrive.offload.disconnect.confirmTitle"
          : "settings.backupDrive.offload.disconnect.title",
      )}
      footer={
        giveUp ? (
          <>
            {cancel}
            <Button variant="danger" onClick={onDiscard} disabled={busy}>
              {t(
                pending.removeFiles
                  ? "settings.backupDrive.offload.disconnect.confirmRemove"
                  : "settings.backupDrive.offload.disconnect.confirmKeep",
              )}
            </Button>
          </>
        ) : (
          cancel
        )
      }
    >
      {giveUp ? (
        <p className="yord-notice yord-notice-danger flex items-start gap-2 text-ui font-medium">
          <AlertIcon className="mt-0.5 h-5 w-5 shrink-0" />
          <span>
            {t(
              pending.lost
                ? "settings.backupDrive.offload.lost"
                : pending.removeFiles
                  ? "settings.backupDrive.offload.disconnect.removeText"
                  : "settings.backupDrive.offload.disconnect.keepText",
              amount,
            )}
          </span>
        </p>
      ) : (
        <div className="space-y-4">
          <p className="yord-body">
            {t("settings.backupDrive.offload.disconnect.body", amount)}
          </p>
          <div className="space-y-2">
            <Button variant="primary" onClick={onFetchBack} disabled={busy}>
              {t("settings.backupDrive.offload.disconnect.back")}
            </Button>
            <p className="yord-meta">
              {t("settings.backupDrive.offload.disconnect.backHint")}
            </p>
          </div>
          <div>
            <Button
              variant="danger"
              size="sm"
              onClick={() => setConfirmed(pending)}
              disabled={busy}
            >
              {t("settings.backupDrive.offload.disconnect.without")}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
