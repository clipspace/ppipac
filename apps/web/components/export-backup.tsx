"use client";

import { useEffect, useState } from "react";

import { useServerBackup } from "@/components/server-backup-provider";
import { Button } from "@/components/ui/button";
import { AlertIcon } from "@/components/ui/icons";
import { useToast } from "@/components/ui/toast";
import { api, isApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import {
  formatServerBackupSize,
  isExportBlockedByServerBackup,
} from "@/lib/server-backup";

/**
 * Per-account data export.
 *
 * This is a manual JSON export to the user's device, not a backup: ppipac no
 * longer keeps backups on the server (Google Drive is the only backup
 * destination). The server refuses the export with 409
 * `server_backup_pending` while a legacy server backup still exists.
 */
export function ExportBackup() {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const { status: serverBackup, refresh } = useServerBackup();
  const [includeMedia, setIncludeMedia] = useState(false);
  const [busy, setBusy] = useState(false);
  const [exportBlocked, setExportBlocked] = useState(false);

  useEffect(() => {
    if (serverBackup && !serverBackup.pending) setExportBlocked(false);
  }, [serverBackup]);

  const blockedByPending = isExportBlockedByServerBackup(
    serverBackup,
    exportBlocked,
  );

  async function download() {
    if (busy || blockedByPending) return;
    setBusy(true);
    try {
      const blob = await api.exportAccount({ includeMedia });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `ppipac-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      pushToast({ message: t("settings.export.done"), tone: "success" });
    } catch (cause) {
      if (isApiError(cause) && cause.code === "server_backup_pending") {
        setExportBlocked(true);
        void refresh();
      }
      pushToast({
        message: t(
          isApiError(cause) && cause.code === "server_backup_pending"
            ? "settings.export.blockedPending"
            : "settings.export.failed",
        ),
        tone: "error",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 space-y-4">
      <p className="yord-meta leading-5">{t("settings.export.lede")}</p>
      {blockedByPending ? (
        <p
          role="alert"
          className="yord-notice yord-notice-danger flex items-start gap-2 text-meta leading-5"
        >
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{t("settings.export.blockedPending")}</span>
        </p>
      ) : null}
      <label
        className={[
          "flex min-h-11 items-start gap-3 rounded-control py-1 text-ui text-ink",
          busy || blockedByPending
            ? "cursor-not-allowed opacity-45"
            : "cursor-pointer",
        ].join(" ")}
      >
        <input
          type="checkbox"
          checked={includeMedia}
          onChange={(event) => setIncludeMedia(event.target.checked)}
          disabled={busy || blockedByPending}
          className="mt-0.5 h-5 w-5 shrink-0 accent-signal"
        />
        <span className="min-w-0">
          {t("settings.export.includeMedia")}
          <span className="yord-meta mt-0.5 block leading-5">
            {t("settings.export.includeMediaHint")}
          </span>
        </span>
      </label>
      <p className="yord-notice yord-notice-warn flex items-start gap-2 text-meta leading-5 text-ink">
        <AlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-signal" />
        <span>{t("settings.export.warning")}</span>
      </p>
      <Button
        variant="secondary"
        onClick={() => void download()}
        disabled={busy || blockedByPending}
        aria-busy={busy}
        className="w-full sm:w-auto"
      >
        {busy
          ? t("settings.export.preparing")
          : t("settings.export.download")}
      </Button>
    </div>
  );
}
