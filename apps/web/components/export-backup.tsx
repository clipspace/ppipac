"use client";

import { useEffect, useState } from "react";

import { useServerBackup } from "@/components/server-backup-provider";
import { Button } from "@/components/ui/button";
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
    <div className="mt-3 space-y-3">
      <p className="text-sm leading-6 text-moss">
        {t("settings.export.lede")}
      </p>
      {blockedByPending ? (
        <p
          role="alert"
          className="border-l-2 border-danger pl-3 text-xs leading-5 text-danger"
        >
          {t("settings.export.blockedPending")}
        </p>
      ) : null}
      <label className="flex items-start gap-2 text-sm text-ink">
        <input
          type="checkbox"
          checked={includeMedia}
          onChange={(event) => setIncludeMedia(event.target.checked)}
          disabled={busy || blockedByPending}
          className="mt-1 h-4 w-4 accent-ink"
        />
        <span>
          {t("settings.export.includeMedia")}
          <span className="block text-xs leading-5 text-moss">
            {t("settings.export.includeMediaHint")}
          </span>
        </span>
      </label>
      <p className="border-l-2 border-signal pl-3 text-xs leading-5 text-moss">
        {t("settings.export.warning")}
      </p>
      <Button
        variant="secondary"
        onClick={() => void download()}
        disabled={busy || blockedByPending}
      >
        {busy
          ? t("settings.export.preparing")
          : t("settings.export.download")}
      </Button>
    </div>
  );
}
