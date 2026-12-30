"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  preselectBackup,
  restoreErrorKey,
  secretKind,
  type RestoreBackup,
  type RestoreBackupList,
} from "./drive-restore";
import type { TranslationKey } from "./i18n";
import {
  RestoreSecretError,
  dropRestoreKey,
  prepareRestoreKey,
  type RestoreKey,
} from "./restore-key";

/**
 * The steps from "choose a backup" to a running restore, without any markup.
 * This file is kept identical in `apps/web/lib` and `apps/mobile/lib`.
 *
 * The typed secret and the opened key live only in refs, for as long as a step
 * needs them; closing, going back and sending all clear them.
 */

export type RestoreStep = "list" | "secret" | "current" | "confirm";

export interface RestoreFlowOptions {
  open: boolean;
  username: string;
  loadBackups: (signal: AbortSignal) => Promise<RestoreBackupList>;
  start: (input: {
    backupId: string;
    key: RestoreKey;
    replaceExisting: boolean;
  }) => Promise<void>;
  onStarted: () => void;
}

function codeOf(cause: unknown): string | null {
  const code = (cause as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : null;
}

const WRONG_SECRET: Record<"password" | "pin", TranslationKey> = {
  password: "settings.backupDrive.restore.secret.wrongPassword",
  pin: "settings.backupDrive.restore.secret.wrongPin",
};

export function useRestoreFlow(options: RestoreFlowOptions) {
  const { open } = options;
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const [step, setStep] = useState<RestoreStep>("list");
  const [list, setList] = useState<RestoreBackupList | null>(null);
  const [selected, setSelected] = useState<RestoreBackup | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);

  const oldSecretRef = useRef<string | null>(null);
  const keyRef = useRef<RestoreKey | null>(null);
  /** Changes when the dialog closes, so that late results are dropped. */
  const runRef = useRef(0);
  const loadRef = useRef<AbortController | null>(null);

  const forget = useCallback(() => {
    oldSecretRef.current = null;
    dropRestoreKey(keyRef.current);
    keyRef.current = null;
  }, []);

  const load = useCallback(async () => {
    loadRef.current?.abort();
    const controller = new AbortController();
    loadRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const next = await optionsRef.current.loadBackups(controller.signal);
      if (controller.signal.aborted) return;
      setList(next);
      setSelected(preselectBackup(next.backups));
    } catch (cause) {
      if (controller.signal.aborted) return;
      setList(null);
      setError(
        codeOf(cause)
          ? restoreErrorKey(codeOf(cause))
          : "settings.backupDrive.loadBackupsError",
      );
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setStep("list");
    setList(null);
    setSelected(null);
    setBusy(false);
    void load();
    return () => {
      runRef.current += 1;
      loadRef.current?.abort();
      forget();
    };
  }, [forget, load, open]);

  const send = useCallback(
    async (replaceExisting: boolean) => {
      const key = keyRef.current;
      if (!key || !selected) return;
      keyRef.current = null;
      const run = runRef.current;
      setBusy(true);
      setError(null);
      try {
        await optionsRef.current.start({
          backupId: selected.id,
          key,
          replaceExisting,
        });
        if (runRef.current === run) optionsRef.current.onStarted();
      } catch (cause) {
        if (runRef.current !== run) return;
        const code = codeOf(cause);
        if (code === "account_not_empty" || code === "backup_not_found") {
          // What was shown is out of date: load it again and say why.
          await load();
          if (runRef.current !== run) return;
          setStep("list");
        } else {
          setStep("secret");
        }
        setError(restoreErrorKey(code));
      } finally {
        dropRestoreKey(key);
        if (runRef.current === run) setBusy(false);
      }
    },
    [load, selected],
  );

  /** The typed secret, for the backup or for this account as it is now. */
  const submitSecret = useCallback(
    async (typed: string) => {
      const backup = selected?.vault;
      if (!backup || !list || !typed) return;
      const run = runRef.current;
      const oldSecret = step === "current" ? oldSecretRef.current : typed;
      if (oldSecret === null) {
        setStep("secret");
        return;
      }
      setBusy(true);
      setError(null);
      try {
        const key = await prepareRestoreKey({
          backup,
          current: list.current_vault,
          username: optionsRef.current.username,
          oldSecret,
          ...(step === "current" ? { currentSecret: typed } : {}),
        });
        if (runRef.current !== run) {
          dropRestoreKey(key);
          return;
        }
        forget();
        keyRef.current = key;
        if (list.account.empty) await send(false);
        else setStep("confirm");
      } catch (cause) {
        if (runRef.current !== run) return;
        if (!(cause instanceof RestoreSecretError)) {
          forget();
          setStep("secret");
          setError("settings.backupDrive.restore.problem.damaged");
        } else if (cause.which === "backup") {
          setError(WRONG_SECRET[secretKind(backup)]);
        } else if (step === "current") {
          setError("settings.backupDrive.restore.secret.wrongCurrent");
        } else {
          oldSecretRef.current = typed;
          setStep("current");
        }
      } finally {
        if (runRef.current === run) setBusy(false);
      }
    },
    [forget, list, selected, send, step],
  );

  const goTo = useCallback(
    (next: "list" | "secret") => {
      forget();
      setError(null);
      setStep(next);
    },
    [forget],
  );

  return {
    step,
    list,
    selected,
    select: setSelected,
    loading,
    busy,
    error,
    reload: load,
    goTo,
    submitSecret,
    confirmReplace: () => send(true),
  };
}

export type RestoreFlow = ReturnType<typeof useRestoreFlow>;
