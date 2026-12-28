"use client";

import { useState, type FormEvent } from "react";

import { useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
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
  return (
    <section className="py-6" aria-labelledby="secret-settings-title">
      <h2 id="secret-settings-title" className="text-md font-semibold text-ink">
        {t("secret.title")}
      </h2>
      <SecretForm kind="password" opensVault={kekSource === "password"} />
      {kekSource === "pin" ? <SecretForm kind="pin" opensVault /> : null}
    </section>
  );
}

function SecretForm({
  kind,
  opensVault,
}: {
  kind: SecretKind;
  opensVault: boolean;
}) {
  const { changeSecret } = useAuth();
  const { t } = useI18n();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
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

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setDone(false);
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
    try {
      await changeSecret(kind, current, next);
      setCurrent("");
      setNext("");
      setRepeat("");
      setDone(true);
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
  }

  return (
    <form className="mt-3 max-w-sm space-y-4" onSubmit={handleSubmit}>
      <p className="text-sm leading-6 text-moss">
        {password ? `${t("secret.others")} ` : null}
        {opensVault ? t("secret.forget") : null}
      </p>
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
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      {done ? (
        <p role="status" className="text-sm text-ink">
          {t("secret.done")}
        </p>
      ) : null}
      <Button type="submit" variant="secondary" disabled={pending}>
        {t(password ? "secret.pwRow" : "secret.pinRow")}
      </Button>
    </form>
  );
}
