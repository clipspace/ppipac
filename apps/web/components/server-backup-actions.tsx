"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { useAuth } from "@/components/providers";
import { useServerBackup } from "@/components/server-backup-provider";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import {
  AlertIcon,
  CheckIcon,
  LockIcon,
  SyncIcon,
  TrashIcon,
  UnlockIcon,
} from "@/components/ui/icons";
import { useI18n } from "@/lib/i18n";
import {
  formatServerBackupSize,
  serverBackupGateState,
  serverBackupMoveBlockReason,
  serverBackupMoveMode,
} from "@/lib/server-backup";

/**
 * The same Move / Delete resolution shown in the forced gate and as an inline
 * card on the settings page. Delete always asks for an explicit confirmation;
 * moving uploads and verifies a fresh Google Drive archive before the server
 * removes anything.
 */
export function ServerBackupActions() {
  const { t } = useI18n();
  const { storageMode, lock } = useAuth();
  const router = useRouter();
  const {
    status,
    actionErrorKey,
    loadErrorKey,
    busy,
    connectBusy,
    moveBusy,
    deleteBusy,
    clearActionError,
    connectDrive,
    moveBackup,
    deleteBackup,
    refresh,
  } = useServerBackup();
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  if (!status?.pending) return null;

  const plainMode = storageMode === "plain";
  const blockReason = serverBackupMoveBlockReason(status, { plainMode });
  const mode = serverBackupMoveMode(status, { plainMode });
  const errorKey = actionErrorKey ?? loadErrorKey;
  const summary = {
    files: status.files.length,
    size: formatServerBackupSize(status.total_bytes) || "0 B",
  };

  async function handleDeleteConfirm() {
    const deleted = await deleteBackup();
    if (deleted) {
      setConfirmingDelete(false);
      clearActionError();
    }
  }

  async function unlock() {
    try {
      if (lock) await lock();
    } catch {
      // The unlock screen can still be opened directly.
    }
    router.push("/unlock");
  }

  function retry() {
    clearActionError();
    void refresh();
  }

  const moveLabel =
    mode === "connect"
      ? connectBusy
        ? t("settings.backupDrive.connecting")
        : t("settings.serverBackup.connectAndMove")
      : moveBusy
        ? t("settings.serverBackup.moving")
        : t("settings.serverBackup.moveToDrive");
  const primaryBusy = mode === "connect" ? connectBusy : moveBusy;

  return (
    <div className="space-y-3">
      <div className="rounded-control border border-rule bg-paper-sunk px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <p className="yord-body font-medium text-ink">
            {t("settings.serverBackup.summary", summary)}
          </p>
          {status.drive_connected ? (
            <span className="inline-flex items-center gap-1.5 text-micro font-medium text-success">
              <CheckIcon className="h-3.5 w-3.5 shrink-0" />
              {t("settings.backupDrive.connected")}
            </span>
          ) : (
            <span className="text-micro text-moss">
              {t("settings.backupDrive.notConnected")}
            </span>
          )}
        </div>
        {status.files.length > 0 ? (
          <ul className="mt-2 max-h-36 divide-y divide-rule overflow-y-auto text-micro leading-5">
            {status.files.map((file) => (
              <li
                key={file.name}
                className="flex items-baseline justify-between gap-3 py-1.5"
              >
                <span className="min-w-0 break-all text-ink">
                  {file.name}
                </span>
                <span className="shrink-0 tabular-nums text-moss">
                  {formatServerBackupSize(file.size_bytes)}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {blockReason ? (
        <div
          role="alert"
          className="yord-notice yord-notice-warn flex items-start gap-2"
        >
          {blockReason === "settings.backupDrive.error.locked" ? (
            <LockIcon className="mt-0.5 h-4 w-4 shrink-0 text-signal" />
          ) : (
            <AlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-signal" />
          )}
          <div className="min-w-0 space-y-2">
            <p>{t(blockReason)}</p>
            {blockReason === "settings.backupDrive.error.locked" ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void unlock()}
                disabled={busy}
              >
                <UnlockIcon className="h-4 w-4 shrink-0" />
                {t("auth.unlock")}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {errorKey ? (
        <div
          role="alert"
          className="yord-notice yord-notice-danger flex flex-wrap items-start gap-x-2 gap-y-1"
        >
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1">{t(errorKey)}</span>
          <Button
            variant="secondary"
            size="sm"
            className="min-h-11 px-3"
            onClick={retry}
            disabled={busy}
          >
            {t("common.tryAgain")}
          </Button>
        </div>
      ) : null}

      <div className="flex flex-col gap-2 sm:flex-row">
        <Button
          variant="primary"
          className="w-full sm:flex-1"
          aria-busy={primaryBusy}
          onClick={() => {
            clearActionError();
            if (mode === "connect") void connectDrive();
            else void moveBackup();
          }}
          disabled={busy || mode === "blocked"}
        >
          {primaryBusy ? (
            <SyncIcon className="h-4 w-4 shrink-0 motion-safe:animate-spin" />
          ) : null}
          {moveLabel}
        </Button>
        <Button
          variant="danger"
          className="w-full sm:flex-1"
          aria-busy={deleteBusy}
          onClick={() => {
            clearActionError();
            setConfirmingDelete(true);
          }}
          disabled={busy}
        >
          <TrashIcon className="h-4 w-4 shrink-0" />
          {t("settings.serverBackup.deleteAction")}
        </Button>
      </div>

      <Modal
        open={confirmingDelete}
        onClose={() => {
          if (deleteBusy) return;
          setConfirmingDelete(false);
          clearActionError();
        }}
        dismissible={!deleteBusy}
        title={t("settings.serverBackup.deleteConfirmTitle")}
        description={t("settings.serverBackup.deleteConfirmBody")}
        footer={
          <>
            <Button
              variant="quiet"
              className="max-sm:flex-1"
              onClick={() => {
                setConfirmingDelete(false);
                clearActionError();
              }}
              disabled={deleteBusy}
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="danger"
              className="max-sm:flex-1"
              aria-busy={deleteBusy}
              onClick={() => void handleDeleteConfirm()}
              disabled={deleteBusy}
            >
              {deleteBusy
                ? t("settings.serverBackup.deleting")
                : t("settings.serverBackup.deleteConfirm")}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="yord-notice yord-notice-plain space-y-1">
            <p className="yord-body font-medium text-ink">
              {t("settings.serverBackup.summary", summary)}
            </p>
            {status.files.length > 0 ? (
              <ul className="max-h-32 space-y-1 overflow-y-auto text-micro leading-5">
                {status.files.map((file) => (
                  <li
                    key={file.name}
                    className="flex items-baseline justify-between gap-3"
                  >
                    <span className="min-w-0 break-all text-ink">
                      {file.name}
                    </span>
                    <span className="shrink-0 tabular-nums text-moss">
                      {formatServerBackupSize(file.size_bytes)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          {errorKey ? (
            <p
              role="alert"
              className="yord-notice yord-notice-danger flex items-start gap-2"
            >
              <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{t(errorKey)}</span>
            </p>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}

/** Non-dismissible blocker shown on every authenticated page while pending. */
export function ServerBackupGate() {
  const { status: authStatus, logout } = useAuth();
  const { status, busy, clearActionError } = useServerBackup();
  const { t } = useI18n();
  const router = useRouter();
  const [logoutBusy, setLogoutBusy] = useState(false);

  const gate = serverBackupGateState(authStatus, status);
  if (!gate.open) return null;

  async function handleLogout() {
    if (logoutBusy) return;
    setLogoutBusy(true);
    try {
      await logout();
      router.replace("/login");
    } finally {
      setLogoutBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={() => undefined}
      dismissible={gate.dismissible}
      width="md"
      title={t("settings.serverBackup.title")}
      description={t("settings.serverBackup.body")}
      footer={
        <Button
          variant="quiet"
          className="max-sm:w-full"
          onClick={() => {
            clearActionError();
            void handleLogout();
          }}
          disabled={logoutBusy || busy}
        >
          {t("settings.logOut")}
        </Button>
      }
    >
      <ServerBackupActions />
    </Modal>
  );
}

/** Non-forced card for the settings export section while a backup is pending. */
export function ServerBackupNotice() {
  const { status } = useServerBackup();
  const { t } = useI18n();
  if (!status?.pending) return null;

  return (
    <div
      role="region"
      aria-label={t("settings.serverBackup.title")}
      className="yord-card space-y-3"
    >
      <div className="flex items-start gap-3">
        <AlertIcon className="mt-0.5 h-5 w-5 shrink-0 text-signal" />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-meta font-medium text-ink">
            {t("settings.serverBackup.title")}
          </p>
          <p className="yord-meta">{t("settings.serverBackup.body")}</p>
        </div>
      </div>
      <ServerBackupActions />
    </div>
  );
}
