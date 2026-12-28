"use client";

import { useEffect, useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n/provider";

/** Disconnecting always asks what happens to the copies; keeping is default. */
export function DriveDisconnectDialog({
  open,
  busy,
  onClose,
  onConfirm,
}: {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onConfirm: (removeFiles: boolean) => void;
}) {
  const { t } = useI18n();
  const name = useId();
  const [removeFiles, setRemoveFiles] = useState(false);

  // Never reopen with the destructive choice still selected.
  useEffect(() => {
    if (open) setRemoveFiles(false);
  }, [open]);

  return (
    <Modal
      open={open}
      onClose={busy ? () => undefined : onClose}
      title={t("settings.backupDrive.disconnectTitle")}
      description={t("settings.backupDrive.disconnectBody")}
      footer={
        <>
          <Button variant="quiet" onClick={onClose} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="danger"
            onClick={() => onConfirm(removeFiles)}
            disabled={busy}
          >
            {t("settings.backupDrive.disconnect")}
          </Button>
        </>
      }
    >
      <fieldset disabled={busy} className="space-y-2">
        <legend className="sr-only">
          {t("settings.backupDrive.disconnectBody")}
        </legend>
        {(
          [
            {
              remove: false,
              label: "settings.backupDrive.disconnectKeep",
              hint: "settings.backupDrive.disconnectKeepHint",
            },
            {
              remove: true,
              label: "settings.backupDrive.disconnectRemove",
              hint: "settings.backupDrive.disconnectRemoveHint",
            },
          ] as const
        ).map((option) => (
          <label
            key={option.label}
            className={`flex cursor-pointer items-start gap-3 rounded-control border px-3 py-2.5 ${
              removeFiles === option.remove ? "border-ink" : "border-rule"
            }`}
          >
            <input
              type="radio"
              name={name}
              checked={removeFiles === option.remove}
              onChange={() => setRemoveFiles(option.remove)}
              className="mt-1 accent-current"
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-ink">
                {t(option.label)}
              </span>
              <span className="block text-xs leading-5 text-moss">
                {t(option.hint)}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
    </Modal>
  );
}
