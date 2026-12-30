"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { useAuth } from "@/components/providers";
import { useServerBackup } from "@/components/server-backup-provider";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { AlertIcon, LockIcon } from "@/components/ui/icons";
import { useI18n } from "@/lib/i18n";
import {
  formatServerBackupSize,
  serverBackupGateState,
  serverBackupMoveBlockReason,
  serverBackupMoveMode,
} from "@/lib/server-backup";

/**
 * The same Move / Delete resolution shown in the forced gate and as an inline
 * card on the settings page. Delete always asks for an explicit confirmation.
 */
export function ServerBackupActions() {
  const { t } = useI18n();
  const { storageMode, lock } = useAuth();
  const router = useRouter();
  const {
    status,
    actionErrorKey,
    busy,
    connectBusy,
    moveBusy,
    deleteBusy,
    clearActionError,
    connectDrive,
    moveBackup,
    deleteBackup,
  } = useServerBackup();
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  if (!status?.pending) return null;

  const plainMode = storageMode === "plain";
  const blockReason = serverBackupMoveBlockReason(status, { plainMode });
  const mode = serverBackupMoveMode(status, { plainMode });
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

  return (
    <div className="space-y-4">
      <div className="rounded-control border border-rule bg-paper-sunk px-4 py-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-sm font-medium text-ink">
            {t("settings.serverBackup.summary", summary)}
          </p>
          {status.drive_connected ? (
            <span className="text-xs text-moss">
              {t("settings.backupDrive.connected")}
            </span>
          ) : (
            <span className="text-xs text-moss">
              {t("settings.backupDrive.notConnected")}
            </span>
          )}
        </div>
        {status.files.length > 0 ? (
          <ul className="mt-2 max-h-36 divide-y divide-rule overflow-y-auto text-xs leading-5">
            {status.files.map((file) => (
              <li
                key={file.name}
                className="flex items-baseline justify-between gap-3 py-1.5"
              >
                <span className="min-w-0 break-all text-ink">
                  {file.name}
                </span>
                <span className="shrink-0 text-moss">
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
          className="flex items-start gap-2 border-l-2 border-signal pl-3 text-xs leading-5 text-ink"
        >
          {blockReason === "settings.backupDrive.error.locked" ? (
            <LockIcon className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <div className="min-w-0">
            <p>{t(blockReason)}</p>
            {blockReason === "settings.backupDrive.error.locked" ? (
              <Button
                variant="secondary"
                size="sm"
                className="mt-2"
                onClick={() => void unlock()}
                disabled={busy}
              >
                {t("auth.unlock")}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {actionErrorKey ? (
        <p
          role="alert"
          className="flex items-start gap-2 border-l-2 border-danger pl-3 text-xs leading-5 text-danger"
        >
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{t(actionErrorKey)}</span>
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          onClick={() => {
            clearActionError();
            if (mode === "connect") void connectDrive();
            else void moveBackup();
          }}
          disabled={busy || mode === "blocked"}
        >
          {mode === "connect"
            ? connectBusy
              ? t("settings.backupDrive.connecting")
              : t("settings.serverBackup.connectAndMove")
            : moveBusy
              ? t("settings.serverBackup.moving")
              : t("settings.serverBackup.moveToDrive")}
        </Button>
        <Button
          variant="danger"
          onClick={() => {
            clearActionError();
            setConfirmingDelete(true);
          }}
          disabled={busy}
        >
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
        {actionErrorKey ? (
          <p
            role="alert"
            className="flex items-start gap-2 border-l-2 border-danger pl-3 text-xs leading-5 text-danger"
          >
            <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{t(actionErrorKey)}</span>
          </p>
        ) : null}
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
      className="rounded-card border border-signal bg-paper-sunk px-4 py-4"
    >
      <div className="flex items-start gap-2">
        <AlertIcon className="mt-0.5 h-5 w-5 shrink-0 text-signal" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-ink">
            {t("settings.serverBackup.title")}
          </p>
          <p className="mt-1 text-xs leading-5 text-moss">
            {t("settings.serverBackup.body")}
          </p>
          <div className="mt-3">
            <ServerBackupActions />
          </div>
        </div>
      </div>
    </div>
  );
}
