"use client";

import { useEffect, useId, useState } from "react";

import { useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { driveErrorKeyFor, isSafeDriveAuthUrl } from "@/lib/drive-backup";
import { shouldShowDriveCard } from "@/lib/drive-media";
import { useI18n } from "@/lib/i18n/provider";

/**
 * The answer per account for this page load. The chat list remounts on every
 * chat change, and "Not now" must hold for the session even if saving failed.
 */
const decisions = new Map<string, boolean>();

/**
 * Invitation to back up to Google Drive. It sits below the chat rows, so its
 * late arrival never moves a row somebody is about to click.
 */
export function DriveBackupCard() {
  const { user, storageMode } = useAuth();
  const { t } = useI18n();
  const { pushToast } = useToast();
  const userId = user?.id ?? null;
  const [visibleFor, setVisibleFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setVisibleFor(null);
    if (!userId || !storageMode || storageMode === "plain") return;
    const known = decisions.get(userId);
    if (known !== undefined) {
      if (known) setVisibleFor(userId);
      return;
    }
    const controller = new AbortController();
    api
      .driveBackupStatus(controller.signal)
      .then((status) => {
        if (controller.signal.aborted) return;
        const show = shouldShowDriveCard(status, {
          storageMode,
          dismissedThisSession: decisions.get(userId) === false,
        });
        decisions.set(userId, show);
        if (show) setVisibleFor(userId);
      })
      .catch(() => {
        // An invitation is not worth an error; the next visit asks again.
      });
    return () => controller.abort();
  }, [storageMode, userId]);

  if (!userId || visibleFor !== userId) return null;

  async function connect() {
    setBusy(true);
    try {
      const { auth_url } = await api.driveBackupConnect();
      if (isSafeDriveAuthUrl(auth_url)) {
        window.location.href = auth_url;
        return;
      }
      pushToast({
        message: t("settings.backupDrive.connectFailed"),
        tone: "error",
      });
    } catch (cause) {
      pushToast({ message: t(driveErrorKeyFor(cause)), tone: "error" });
    }
    setBusy(false);
  }

  function dismiss(id: string) {
    decisions.set(id, false);
    setVisibleFor(null);
    api.driveBackupDismissPrompt().catch(() => {
      // Not saved: the card may return after a reload, not in this session.
    });
  }

  return (
    <DriveBackupCardView
      busy={busy}
      onConnect={() => void connect()}
      onDismiss={() => dismiss(userId)}
    />
  );
}

export function DriveBackupCardView({
  busy,
  onConnect,
  onDismiss,
}: {
  busy: boolean;
  onConnect: () => void;
  onDismiss: () => void;
}) {
  const { t } = useI18n();
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className="shrink-0 border-t border-rule bg-paper px-4 py-3"
    >
      <p id={titleId} className="text-sm font-medium text-ink">
        {t("settings.backupDrive.card.title")}
      </p>
      <p className="mt-1 text-xs leading-5 text-moss">
        {t("settings.backupDrive.card.body")}
      </p>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" onClick={onConnect} disabled={busy}>
          {t(
            busy
              ? "settings.backupDrive.connecting"
              : "settings.backupDrive.card.connect",
          )}
        </Button>
        <Button variant="quiet" size="sm" onClick={onDismiss} disabled={busy}>
          {t("settings.backupDrive.card.notNow")}
        </Button>
      </div>
    </section>
  );
}
