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
import { Field } from "@/components/ui/field";
import { api, isApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { registrationGate, validateUsername } from "@/lib/instance";
import { consumeReturnTo } from "@/lib/storage";

const authInputClass =
  "yord-input min-h-12 rounded-card border-edge bg-paper-raised px-3 text-message leading-[22px] focus-visible:border-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:opacity-45";

const linkClass =
  "-my-3 inline-block rounded-[4px] py-3 font-medium text-signal underline decoration-signal/40 underline-offset-4 transition-colors hover:text-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

interface RegisterFieldErrors {
  username?: string;
  password?: string;
  passwordConfirm?: string;
}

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
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<RegisterFieldErrors>({});
  const [raceClosed, setRaceClosed] = useState(false);

  const gate = registrationGate(instance);
  const closed = gate === "closed" || raceClosed;

  function validate(): string | null {
    const next: RegisterFieldErrors = {};
    const nameProblem = validateUsername(username);
    if (nameProblem) next.username = t("auth.usernameHint");
    if (password.length < 8) next.password = t("auth.passwordMinError");
    if (password !== passwordConfirm) {
      next.passwordConfirm = t("auth.passwordsDontMatch");
    }
    setFieldErrors(next);
    if (next.username) return next.username;
    if (next.password) return next.password;
    if (next.passwordConfirm) return next.passwordConfirm;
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
        setFieldErrors({ username: t("auth.usernameTaken") });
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
        <div className="flex flex-col gap-[18px]">
          <p className="yord-notice yord-notice-signal text-meta leading-[18px]">
            {t("auth.registrationClosedHint")}
          </p>
          <Link href="/login" className={buttonClass("primary", "md", "w-full")}>
            {t("auth.goToSignIn")}
          </Link>
        </div>
      </AuthShell>
    );
  }

  const usernameError = fieldErrors.username;
  const passwordError = fieldErrors.password;
  const confirmError = fieldErrors.passwordConfirm;

  return (
    <AuthShell
      title={t("auth.createAccount")}
      lede={t("auth.createAccountLede")}
      aside={
        <p>
          {t("auth.alreadyHaveAccount")}{" "}
          <Link href="/login" className={linkClass}>
            {t("auth.signIn")}
          </Link>
          .
        </p>
      }
    >
      <form
        onSubmit={handleSubmit}
        className="flex flex-col gap-[18px] [&_label]:text-meta [&_label]:font-medium [&_label]:text-moss"
        noValidate
        aria-busy={pending}
      >
        <Field
          label={t("auth.username")}
          htmlFor="register-username"
          error={usernameError}
          hint={t("auth.usernameHint")}
        >
          <input
            id="register-username"
            name="username"
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            placeholder="alice"
            value={username}
            onChange={(event) => {
              setUsername(event.target.value);
              if (fieldErrors.username) {
                setFieldErrors((current) => ({ ...current, username: undefined }));
              }
              setError(null);
            }}
            className={authInputClass}
            disabled={pending}
            aria-invalid={usernameError ? true : undefined}
            aria-describedby={
              usernameError
                ? "register-username-error"
                : "register-username-hint"
            }
          />
        </Field>

        <Field
          label={t("auth.password")}
          htmlFor="register-password"
          error={passwordError}
          hint={t("auth.passwordMinError")}
        >
          <div className="relative">
            <input
              id="register-password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              autoCapitalize="none"
              required
              placeholder={t("auth.passwordPlaceholder")}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                if (fieldErrors.password) {
                  setFieldErrors((current) => ({ ...current, password: undefined }));
                }
                setError(null);
              }}
              className={`${authInputClass} pr-16`}
              disabled={pending}
              aria-invalid={passwordError ? true : undefined}
              aria-describedby={
                passwordError
                  ? "register-password-error"
                  : "register-password-hint"
              }
            />
            <button
              type="button"
              onClick={() => setShowPassword((value) => !value)}
              aria-label={showPassword ? t("auth.hidePassword") : t("auth.showPassword")}
              aria-pressed={showPassword}
              className="absolute inset-y-0 right-0 inline-flex min-h-11 min-w-11 items-center justify-center rounded-card px-3 text-meta font-medium text-moss transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
            >
              {showPassword ? t("common.hide") : t("common.show")}
            </button>
          </div>
        </Field>

        <Field
          label={t("auth.confirmPassword")}
          htmlFor="register-password-confirm"
          error={confirmError}
        >
          <div className="relative">
            <input
              id="register-password-confirm"
              name="password-confirm"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              autoCapitalize="none"
              required
              value={passwordConfirm}
              onChange={(event) => {
                setPasswordConfirm(event.target.value);
                if (fieldErrors.passwordConfirm) {
                  setFieldErrors((current) => ({
                    ...current,
                    passwordConfirm: undefined,
                  }));
                }
                setError(null);
              }}
              className={`${authInputClass} pr-16`}
              disabled={pending}
              aria-invalid={confirmError ? true : undefined}
              aria-describedby={
                confirmError ? "register-password-confirm-error" : undefined
              }
            />
            <button
              type="button"
              onClick={() => setShowPassword((value) => !value)}
              aria-label={showPassword ? t("auth.hidePassword") : t("auth.showPassword")}
              aria-pressed={showPassword}
              className="absolute inset-y-0 right-0 inline-flex min-h-11 min-w-11 items-center justify-center rounded-card px-3 text-meta font-medium text-moss transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
            >
              {showPassword ? t("common.hide") : t("common.show")}
            </button>
          </div>
        </Field>

        <StorageModeFieldset mode={mode} onChange={setMode} />

        {mode === "encrypted" ? (
          <p className="yord-notice yord-notice-signal text-meta leading-[18px]">
            {t("auth.encryptedModeNote")}
          </p>
        ) : (
          <p className="yord-notice yord-notice-warn text-meta leading-[18px]">
            {t("auth.plainModeNote")}
          </p>
        )}

        {error ? (
          <p
            id="register-error"
            role="alert"
            className="yord-notice yord-notice-danger text-meta leading-[18px]"
          >
            {error}
          </p>
        ) : null}

        <Button
          type="submit"
          variant="primary"
          size="md"
          className="w-full"
          disabled={pending || !username.trim() || !password || !passwordConfirm}
          aria-busy={pending}
        >
          {pending
            ? mode === "encrypted"
              ? t("auth.creatingVault")
              : t("auth.creatingAccount")
            : t("auth.createAccount")}
        </Button>

        <p className="yord-micro">{t("auth.keyDerivedOnDevice")}</p>
      </form>
    </AuthShell>
  );
}
