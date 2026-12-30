"use client";

import { useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";

import { useDriveRestore } from "@/components/drive-restore-provider";
import { useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { driveErrorKeyFor, isSafeDriveAuthUrl } from "@/lib/drive-backup";
import { shouldShowDriveCard, type DriveStatus } from "@/lib/drive-media";
import { shouldShowRestoreCard } from "@/lib/drive-restore";
import { useI18n } from "@/lib/i18n/provider";
import { markRestoreWanted } from "@/lib/restore-store";

/**
 * The answer per account for this page load. The chat list remounts on every
 * chat change, and "Not now" must hold for the session even if saving failed.
 */
const statuses = new Map<string, DriveStatus>();
const backupDismissed = new Set<string>();
const restoreDismissed = new Set<string>();

/**
 * Invitation to back up to Google Drive, or on an empty account to get a
 * backup back. It sits below the chat rows, so its late arrival never moves a
 * row somebody is about to click.
 */
export function DriveBackupCard({ empty = false }: { empty?: boolean }) {
  const { user, storageMode } = useAuth();
  const { t } = useI18n();
  const { pushToast } = useToast();
  const { supported, restore } = useDriveRestore();
  const router = useRouter();
  const userId = user?.id ?? null;
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [, redraw] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setLoadedFor(null);
    if (!userId || !storageMode || storageMode === "plain") return;
    if (statuses.has(userId)) {
      setLoadedFor(userId);
      return;
    }
    const controller = new AbortController();
    api
      .driveBackupStatus(controller.signal)
      .then((status) => {
        if (controller.signal.aborted) return;
        statuses.set(userId, status);
        setLoadedFor(userId);
      })
      .catch(() => {
        // An invitation is not worth an error; the next visit asks again.
      });
    return () => controller.abort();
  }, [storageMode, userId]);

  if (!userId || loadedFor !== userId) return null;
  const status = statuses.get(userId);
  const offersRestore = shouldShowRestoreCard(status, {
    empty,
    supported,
    active: restore?.active === true,
    dismissedThisSession: restoreDismissed.has(userId),
  });
  if (
    !offersRestore &&
    !shouldShowDriveCard(status, {
      storageMode,
      dismissedThisSession: backupDismissed.has(userId),
    })
  ) {
    return null;
  }

  async function connect(toRestore: boolean) {
    setBusy(true);
    try {
      const { auth_url } = await api.driveBackupConnect();
      if (isSafeDriveAuthUrl(auth_url)) {
        if (toRestore) markRestoreWanted();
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

  function openRestore(id: string) {
    if (!statuses.get(id)?.connected) {
      void connect(true);
      return;
    }
    markRestoreWanted();
    router.push("/app/settings#drive-backup-settings-title");
  }

  function dismiss(id: string) {
    redraw((value) => value + 1);
    if (offersRestore) {
      restoreDismissed.add(id);
      return;
    }
    backupDismissed.add(id);
    api.driveBackupDismissPrompt().catch(() => {
      // Not saved: the card may return after a reload, not in this session.
    });
  }

  return (
    <DriveBackupCardView
      kind={offersRestore ? "restore" : "backup"}
      busy={busy}
      onConnect={() => (offersRestore ? openRestore(userId) : void connect(false))}
      onDismiss={() => dismiss(userId)}
    />
  );
}

export function DriveBackupCardView({
  kind = "backup",
  busy,
  onConnect,
  onDismiss,
}: {
  kind?: "backup" | "restore";
  busy: boolean;
  onConnect: () => void;
  onDismiss: () => void;
}) {
  const { t } = useI18n();
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className="yord-card mx-3 my-2 shrink-0 space-y-1.5 sm:mx-4"
    >
      <p id={titleId} className="yord-label text-ink">
        {t(
          kind === "restore"
            ? "settings.backupDrive.restore.card.title"
            : "settings.backupDrive.card.title",
        )}
      </p>
      <p className="yord-meta">
        {t(
          kind === "restore"
            ? "settings.backupDrive.restore.card.body"
            : "settings.backupDrive.card.body",
        )}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          size="sm"
          onClick={onConnect}
          disabled={busy}
          className="max-sm:flex-1"
        >
          {t(
            busy
              ? "settings.backupDrive.connecting"
              : kind === "restore"
                ? "settings.backupDrive.restore.title"
                : "settings.backupDrive.card.connect",
          )}
        </Button>
        <Button
          variant="quiet"
          size="sm"
          onClick={onDismiss}
          disabled={busy}
          className="max-sm:flex-1"
        >
          {t("settings.backupDrive.card.notNow")}
        </Button>
      </div>
    </section>
  );
}
