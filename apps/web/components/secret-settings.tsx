"use client";

import { useId, useState, type FormEvent } from "react";

import { useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Field, inputClass } from "@/components/ui/field";
import { ChevronRightIcon } from "@/components/ui/icons";
import { isApiError } from "@/lib/api";
import { PIN_MIN_LENGTH, VaultUnlockError } from "@/lib/crypto";
import { useI18n } from "@/lib/i18n";

type SecretKind = "password" | "pin";

const SECRET_MIN: Record<SecretKind, number> = {
  password: 8,
  pin: PIN_MIN_LENGTH,
};

/** Change the account password and, for vaults that have one, the vault PIN. */
export function SecretSettings() {
  const { kekSource } = useAuth();
  const { t } = useI18n();
  const [openRow, setOpenRow] = useState<{
    kind: SecretKind;
    opensVault: boolean;
  } | null>(null);
  const [done, setDone] = useState(false);

  const rows: Array<{ kind: SecretKind; opensVault: boolean }> = [
    { kind: "password", opensVault: kekSource === "password" },
  ];
  if (kekSource === "pin") {
    rows.push({ kind: "pin", opensVault: true });
  }

  return (
    <section className="py-6" aria-labelledby="secret-settings-title">
      <h2 id="secret-settings-title" className="yord-section">
        {t("secret.title")}
      </h2>
      <div className="mt-3 max-w-xl divide-y divide-rule">
        {rows.map((row) => (
          <button
            key={row.kind}
            type="button"
            aria-haspopup="dialog"
            onClick={() => {
              setDone(false);
              setOpenRow(row);
            }}
            className="yord-row min-h-14 w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
          >
            <span className="yord-row-copy">
              <span className="yord-row-title">
                {t(row.kind === "password" ? "secret.pwRow" : "secret.pinRow")}
              </span>
            </span>
            <ChevronRightIcon className="h-4 w-4 shrink-0 text-moss" />
          </button>
        ))}
      </div>
      {done ? (
        <p role="status" className="mt-2 text-meta text-ink">
          {t("secret.done")}
        </p>
      ) : null}
      {openRow ? (
        <SecretForm
          kind={openRow.kind}
          opensVault={openRow.opensVault}
          onClose={() => setOpenRow(null)}
          onChanged={() => {
            setOpenRow(null);
            setDone(true);
          }}
        />
      ) : null}
    </section>
  );
}

function SecretForm({
  kind,
  opensVault,
  onClose,
  onChanged,
}: {
  kind: SecretKind;
  opensVault: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { changeSecret } = useAuth();
  const { t } = useI18n();
  const formId = useId();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const password = kind === "password";
  const fields = [
    {
      name: "current",
      label: t(password ? "secret.curPw" : "secret.curPin"),
      value: current,
      set: setCurrent,
      autoComplete: password ? "current-password" : "off",
    },
    {
      name: "next",
      label: t(password ? "secret.newPw" : "secret.newPin"),
      value: next,
      set: setNext,
      autoComplete: password ? "new-password" : "off",
    },
    {
      name: "repeat",
      label: t("secret.repeat"),
      value: repeat,
      set: setRepeat,
      autoComplete: password ? "new-password" : "off",
    },
  ];
  const description = [
    password ? t("secret.others") : null,
    opensVault ? t("secret.forget") : null,
  ]
    .filter(Boolean)
    .join(" ");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (next.length < SECRET_MIN[kind]) {
      setError(t("secret.tooShort", { min: SECRET_MIN[kind] }));
      return;
    }
    if (next !== repeat) {
      setError(t("secret.mismatch"));
      return;
    }
    setPending(true);
    setError(null);
    let changed = false;
    try {
      await changeSecret(kind, current, next);
      setCurrent("");
      setNext("");
      setRepeat("");
      changed = true;
    } catch (cause) {
      const wrongCurrent =
        (cause instanceof VaultUnlockError && cause.code === "wrong_pin") ||
        (isApiError(cause) && cause.code === "wrong_password");
      setError(
        wrongCurrent
          ? t("secret.wrong")
          : cause instanceof Error
            ? cause.message
            : String(cause),
      );
    } finally {
      setPending(false);
    }
    if (changed) onChanged();
  }

  return (
    <Modal
      open
      onClose={() => {
        if (!pending) onClose();
      }}
      title={t(password ? "secret.pwRow" : "secret.pinRow")}
      description={description}
      footer={
        <>
          <Button
            variant="quiet"
            onClick={onClose}
            disabled={pending}
            className="max-sm:flex-1"
          >
            {t("common.cancel")}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            disabled={pending}
            className="max-sm:flex-1"
          >
            {t(password ? "secret.pwRow" : "secret.pinRow")}
          </Button>
        </>
      }
    >
      <form id={formId} className="space-y-4" onSubmit={handleSubmit}>
        {fields.map((field) => (
          <Field
            key={field.name}
            htmlFor={`${kind}-${field.name}`}
            label={field.label}
          >
            <input
              id={`${kind}-${field.name}`}
              type="password"
              required
              className={inputClass}
              value={field.value}
              autoComplete={field.autoComplete}
              disabled={pending}
              onChange={(event) => field.set(event.target.value)}
            />
          </Field>
        ))}
        {error ? (
          <p role="alert" className="yord-notice yord-notice-danger">
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
