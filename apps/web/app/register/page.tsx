"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { StorageMode } from "@ppipac/contracts";

import { AuthShell } from "@/components/auth/auth-shell";
import { GuestOnly } from "@/components/auth/require-auth";
import { StorageModeFieldset } from "@/components/auth/storage-mode-fieldset";
import { useInstance } from "@/components/instance-provider";
import { authErrorMessage, useAuth } from "@/components/providers";
import { Button, buttonClass } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { api, isApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { registrationGate, validateUsername } from "@/lib/instance";
import { consumeReturnTo } from "@/lib/storage";

export default function RegisterPage() {
  return (
    <GuestOnly>
      <RegisterForm />
    </GuestOnly>
  );
}

function RegisterForm() {
  const { register } = useAuth();
  const { t } = useI18n();
  const router = useRouter();
  const { instance, refresh } = useInstance();
  const [mode, setMode] = useState<StorageMode>("encrypted");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [raceClosed, setRaceClosed] = useState(false);

  const gate = registrationGate(instance);
  const closed = gate === "closed" || raceClosed;

  function validate(): string | null {
    const nameProblem = validateUsername(username);
    if (nameProblem) return t("auth.usernameHint");
    if (password.length < 8) return t("auth.passwordMinError");
    if (password !== passwordConfirm) return t("auth.passwordsDontMatch");
    return null;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }

    setError(null);
    setPending(true);
    try {
      // Ask before deriving the vault key. That derivation is deliberately
      // slow (Argon2id over the password), so a name that cannot be
      // registered should cost one round trip, not a minute of hashing.
      const check = await api.checkUsername({ username: username.trim() });
      if (!check.registration_open) {
        setRaceClosed(true);
        void refresh();
        return;
      }
      if (!check.available) {
        setError(t("auth.usernameTaken"));
        setPending(false);
        return;
      }
      const result = await register({ username: username.trim(), password, mode });
      const returnTo = consumeReturnTo();
      router.replace(result.locked ? "/unlock" : (returnTo ?? "/app"));
    } catch (cause) {
      if (
        isApiError(cause) &&
        (cause.code === "registration_closed" || cause.status === 403)
      ) {
        setRaceClosed(true);
        void refresh();
        return;
      }
      setError(authErrorMessage(cause, t));
      setPending(false);
    }
  }

  if (closed) {
    return (
      <AuthShell
        title={t("auth.registrationClosed")}
        lede={t("auth.registrationClosedLede")}
      >
        <div className="space-y-5">
          <p className="rounded-md bg-tertiary-container px-4 py-3 text-body-medium text-on-tertiary-container">
            {t("auth.registrationClosedHint")}
          </p>
          <Link href="/login" className={buttonClass("primary", "md", "w-full")}>
            {t("auth.goToSignIn")}
          </Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title={t("auth.createAccount")}
      lede={t("auth.createAccountLede")}
      aside={
        <p>
          {t("auth.alreadyHaveAccount")}{" "}
          <Link
            href="/login"
            className="text-primary underline underline-offset-4"
          >
            {t("auth.signIn")}
          </Link>
          .
        </p>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        <Field label={t("auth.username")} htmlFor="register-username">
          <input
            id="register-username"
            name="username"
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            className={inputClass}
            aria-describedby="register-username-hint"
          />
        </Field>
        <p id="register-username-hint" className="-mt-3 text-body-small text-on-surface-variant">
          {t("auth.usernameHint")}
        </p>

        <Field label={t("auth.password")} htmlFor="register-password">
          <input
            id="register-password"
            name="password"
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className={inputClass}
            aria-describedby="register-password-hint"
          />
        </Field>
        <p id="register-password-hint" className="-mt-3 text-body-small text-on-surface-variant">
          {t("auth.passwordMinError")}
        </p>

        <Field label={t("auth.confirmPassword")} htmlFor="register-password-confirm">
          <input
            id="register-password-confirm"
            name="password-confirm"
            type="password"
            autoComplete="new-password"
            required
            value={passwordConfirm}
            onChange={(event) => setPasswordConfirm(event.target.value)}
            className={inputClass}
          />
        </Field>

        <StorageModeFieldset mode={mode} onChange={setMode} />

        {mode === "encrypted" ? (
          <p className="rounded-md bg-tertiary-container px-4 py-3 text-body-small text-on-tertiary-container">
            {t("auth.encryptedModeNote")}
          </p>
        ) : (
          <p className="rounded-md bg-tertiary-container px-4 py-3 text-body-small text-on-tertiary-container">
            {t("auth.plainModeNote")}
          </p>
        )}

        {error ? (
          <p role="alert" className="rounded-md bg-error-container px-4 py-3 text-body-medium text-on-error-container">
            {error}
          </p>
        ) : null}

        <Button
          type="submit"
          variant="primary"
          className="w-full"
          disabled={pending || !username.trim() || !password || !passwordConfirm}
        >
          {pending
            ? mode === "encrypted"
              ? t("auth.creatingVault")
              : t("auth.creatingAccount")
            : t("auth.createAccount")}
        </Button>
      </form>
    </AuthShell>
  );
}
