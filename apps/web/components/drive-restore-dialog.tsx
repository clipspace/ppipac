"use client";

import { useEffect, useId, useState } from "react";

import { useDriveRestore } from "@/components/drive-restore-provider";
import { useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Field, inputClass } from "@/components/ui/field";
import { AlertIcon, RetryIcon } from "@/components/ui/icons";
import { api } from "@/lib/api";
import { formatDriveSize } from "@/lib/drive-media";
import {
  backupProblemKey,
  formatBackupDate,
  restoreCountsText,
  secretKind,
  type RestoreBackup,
} from "@/lib/drive-restore";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import { useRestoreFlow } from "@/lib/use-restore-flow";

/** Choose a backup, open it on this device, confirm what it replaces. */
export function DriveRestoreDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const { t, locale } = useI18n();
  const { start } = useDriveRestore();
  const flow = useRestoreFlow({
    open,
    username: user?.username ?? "",
    loadBackups: api.driveRestoreBackups,
    start,
    onStarted: onClose,
  });
  const [secret, setSecret] = useState("");
  const secretId = useId();
  const formId = useId();
  const { step, list, selected, busy, error } = flow;

  // Whatever was typed belongs to one step of one visit only.
  useEffect(() => setSecret(""), [open, step]);

  const date = selected
    ? (formatBackupDate(selected.created_at, locale) ?? "—")
    : "";
  const asksCurrent = step === "current";
  const vault = asksCurrent ? list?.current_vault : selected?.vault;
  const kind = vault ? secretKind(vault) : "password";
  const currentKind = list ? secretKind(list.current_vault) : "password";

  const submit = () => {
    const typed = secret;
    setSecret("");
    void flow.submitSecret(typed);
  };

  const cancel = (
    <Button
      variant="secondary"
      onClick={onClose}
      disabled={busy}
      className="max-sm:flex-1"
    >
      {t("common.cancel")}
    </Button>
  );

  return (
    <Modal
      open={open}
      onClose={busy ? () => undefined : onClose}
      dismissible={!busy}
      width="md"
      title={t(
        step === "confirm"
          ? "settings.backupDrive.restore.confirm.title"
          : step === "list"
            ? "settings.backupDrive.restore.choose"
            : "settings.backupDrive.restore.title",
      )}
      footer={
        step === "list" ? (
          <>
            {cancel}
            <Button
              variant="primary"
              disabled={flow.loading || !selected}
              onClick={() => flow.goTo("secret")}
              className="max-sm:flex-1"
            >
              {t("settings.backupDrive.restore.continue")}
            </Button>
          </>
        ) : step === "confirm" ? (
          <>
            {cancel}
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => void flow.confirmReplace()}
              className="max-sm:flex-1"
            >
              {t("settings.backupDrive.restore.confirm.action")}
            </Button>
          </>
        ) : (
          <>
            {cancel}
            <Button
              type="submit"
              form={formId}
              variant="primary"
              disabled={busy || !secret}
              className="max-sm:flex-1"
            >
              {t(
                busy
                  ? "settings.backupDrive.restore.phase.checking"
                  : list && !list.account.empty
                    ? "settings.backupDrive.restore.continue"
                    : "settings.backupDrive.restore.start",
              )}
            </Button>
          </>
        )
      }
    >
      {step === "list" ? (
        <div className="space-y-3">
          {error ? (
            <div role="alert" className="space-y-2">
              <p className="yord-notice yord-notice-danger">{t(error)}</p>
              {list ? null : (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void flow.reload()}
                >
                  <RetryIcon className="h-4 w-4" />
                  {t("common.tryAgain")}
                </Button>
              )}
            </div>
          ) : null}
          {flow.loading ? (
            <div className="space-y-2" aria-busy="true" role="status">
              <span className="sr-only">
                {t("settings.backupDrive.loadingBackups")}
              </span>
              <div className="skeleton h-14 w-full rounded-control" />
              <div className="skeleton h-14 w-full rounded-control" />
            </div>
          ) : list ? (
            <RestoreBackupChoice
              backups={list.backups}
              selectedId={selected?.id ?? null}
              onSelect={flow.select}
            />
          ) : null}
        </div>
      ) : step === "confirm" && list ? (
        <div className="space-y-3 text-base leading-6 text-ink">
          <p>{t("settings.backupDrive.restore.confirm.body", { date })}</p>
          <p className="yord-notice yord-notice-danger flex items-start gap-2 font-medium">
            <AlertIcon className="mt-0.5 h-5 w-5 shrink-0" />
            <span>{restoreCountsText(list.account, locale, t)}</span>
          </p>
          <p className="text-sm leading-5 text-moss">
            {t("settings.backupDrive.restore.confirm.devices")}
          </p>
        </div>
      ) : (
        <form
          id={formId}
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy && secret) submit();
          }}
          className="space-y-4"
        >
          <p className="text-base leading-6 text-ink">
            {asksCurrent
              ? t("settings.backupDrive.restore.secret.currentHint")
              : `${date} · ${formatDriveSize(selected?.size ?? 0, locale)}`}
          </p>
          <Field
            label={t(secretLabelKey(asksCurrent, kind))}
            htmlFor={secretId}
            hint={
              asksCurrent
                ? undefined
                : t(
                    kind === "password"
                      ? "settings.backupDrive.restore.secret.passwordHint"
                      : "settings.backupDrive.restore.secret.pinHint",
                  )
            }
            error={
              error ? t(error, { username: selected?.username ?? "" }) : null
            }
          >
            <input
              key={step}
              id={secretId}
              type="password"
              autoComplete="off"
              autoFocus
              value={secret}
              disabled={busy}
              onChange={(event) => setSecret(event.target.value)}
              aria-invalid={error ? true : undefined}
              className={inputClass}
            />
          </Field>
          <div className="space-y-1.5 text-sm leading-5 text-moss">
            <p>
              {t(
                currentKind === "password"
                  ? "settings.backupDrive.restore.secret.afterPassword"
                  : "settings.backupDrive.restore.secret.afterPin",
              )}
            </p>
            <p>{t("settings.backupDrive.restore.secret.local")}</p>
            {list?.account.empty ? (
              <p>{t("settings.backupDrive.restore.confirm.devices")}</p>
            ) : null}
          </div>
        </form>
      )}
    </Modal>
  );
}

function secretLabelKey(
  current: boolean,
  kind: "password" | "pin",
): TranslationKey {
  if (current) {
    return kind === "password"
      ? "settings.backupDrive.restore.secret.currentPassword"
      : "settings.backupDrive.restore.secret.currentPin";
  }
  return kind === "password"
    ? "settings.backupDrive.restore.secret.password"
    : "settings.backupDrive.restore.secret.pin";
}

export function RestoreBackupChoice({
  backups,
  selectedId,
  onSelect,
}: {
  backups: readonly RestoreBackup[];
  selectedId: string | null;
  onSelect: (backup: RestoreBackup) => void;
}) {
  const { t, locale } = useI18n();
  const name = useId();
  if (backups.length === 0) {
    return (
      <div className="space-y-1.5">
        <p className="text-sm font-medium text-ink">
          {t("settings.backupDrive.restore.empty")}
        </p>
        <p className="text-sm leading-5 text-moss">
          {t("settings.backupDrive.restore.emptyHint")}
        </p>
      </div>
    );
  }
  return (
    <fieldset className="max-h-[50vh] space-y-2 overflow-y-auto">
      <legend className="sr-only">
        {t("settings.backupDrive.restore.choose")}
      </legend>
      {backups.map((entry) => {
        const usable = !entry.problem;
        const chosen = entry.id === selectedId;
        return (
          <label
            key={entry.id}
            className={`flex min-h-14 items-start gap-3 rounded-control border px-3 py-3 transition-colors ${
              chosen
                ? "border-ink bg-paper-sunk"
                : "border-rule hover:border-edge"
            } ${
              usable ? "cursor-pointer" : "cursor-not-allowed bg-paper-sunk"
            }`}
          >
            <input
              type="radio"
              name={name}
              checked={chosen}
              disabled={!usable}
              onChange={() => onSelect(entry)}
              className="peer sr-only"
            />
            <span
              aria-hidden="true"
              className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 peer-focus-visible:ring-2 peer-focus-visible:ring-signal peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-paper ${
                chosen ? "border-ink" : "border-edge"
              }`}
            >
              {chosen ? (
                <span className="h-2.5 w-2.5 rounded-full bg-ink" />
              ) : null}
            </span>
            <span className="min-w-0 flex-1">
              <span
                className={`block text-sm font-medium ${
                  usable ? "text-ink" : "text-moss"
                }`}
              >
                {formatBackupDate(entry.created_at, locale) ?? "—"}
              </span>
              <span className="block text-sm leading-5 text-moss">
                {[
                  formatDriveSize(entry.size, locale),
                  entry.made_by_current_vault
                    ? t("settings.backupDrive.restore.madeHere")
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {entry.problem ? (
                <span className="mt-1 flex items-start gap-1.5 text-sm leading-5 text-danger">
                  <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    {t(backupProblemKey(entry.problem), {
                      username: entry.username ?? "—",
                    })}
                  </span>
                </span>
              ) : null}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}
