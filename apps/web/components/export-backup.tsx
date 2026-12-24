//Co-created by ai DeepSeek V4.1 Flash 1017
"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { api, isApiError } from "@/lib/api";

/**
 * Per-account backup download.
 *
 * The endpoint exports only the caller's vault, so this is offered to every
 * user, not just the owner. The file is plain JSON: the server decrypts it for
 * the download, and the browser writes it to the user's disk as-is. Restore is
 * not implemented yet, and the copy says so.
 */
export function ExportBackup() {
  const { pushToast } = useToast();
  const [includeMedia, setIncludeMedia] = useState(false);
  const [busy, setBusy] = useState(false);

  async function download() {
    if (busy) return;
    setBusy(true);
    try {
      const blob = await api.exportAccount({ includeMedia });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `ppipac-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      pushToast({ message: "Backup downloaded.", tone: "success" });
    } catch (cause) {
      pushToast({
        message: isApiError(cause)
          ? cause.displayMessage
          : "The backup could not be downloaded.",
        tone: "error",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 space-y-3">
      <p className="text-body-medium text-on-surface-variant">
        Download every chat, message, and preference in this account as one JSON
        file. Deleted messages are included because the archive is part of the
        account. Attachments stay out unless you ask for them, since base64
        media makes the file much larger.
      </p>
      <label className="flex items-start gap-2 text-body-medium text-on-surface">
        <input
          type="checkbox"
          checked={includeMedia}
          onChange={(event) => setIncludeMedia(event.target.checked)}
          className="mt-1 h-4 w-4 accent-primary"
        />
        <span>
          Include attachment bytes
          <span className="block text-body-small text-on-surface-variant">
            Voice notes, photos, and documents are embedded in the JSON. The
            download can take a while.
          </span>
        </span>
      </label>
      <p className="rounded-md bg-surface-container-low px-4 py-3 text-body-small text-on-surface-variant">
        The file is decrypted plaintext. Store it somewhere you trust. There is
        no import button yet, so keep the file as an archive rather than a
        restorable snapshot.
      </p>
      <Button variant="secondary" onClick={() => void download()} disabled={busy}>
        {busy ? "Preparing the backup…" : "Download backup"}
      </Button>
    </div>
  );
}
