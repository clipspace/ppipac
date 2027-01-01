"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { AuthShell } from "@/components/auth/auth-shell";
import { GuestOnly } from "@/components/auth/require-auth";
import { useInstance } from "@/components/instance-provider";
import { authErrorMessage, useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Field, underlineInputClass } from "@/components/ui/field";
import { useI18n } from "@/lib/i18n";
import { registrationGate } from "@/lib/instance";
import { consumeReturnTo } from "@/lib/storage";

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

const TEXT_LINK = `inline-flex min-h-11 items-center font-medium transition-colors ${FOCUS_RING}`;

export default function LoginPage() {
  return (
    <GuestOnly>
      <LoginForm />
    </GuestOnly>
  );
}

function LoginForm() {
  const { login, storageMigrationRequired } = useAuth();
  const { t } = useI18n();
  const { instance } = useInstance();
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const registrationClosed = registrationGate(instance) === "closed";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError(null);
    setPending(true);
    try {
      const result = await login(username, password);
      const returnTo = consumeReturnTo();
      router.replace(result.locked ? "/unlock" : (returnTo ?? "/app"));
    } catch (cause) {
      setError(authErrorMessage(cause, t));
      setPending(false);
    }
  }

  return (
    <AuthShell
      title={t("auth.signIn")}
      lede={t("auth.signInLede")}
      aside={
        <div className="flex flex-col gap-1">
          {registrationClosed ? (
            <p>{t("auth.registrationClosedHint")}</p>
          ) : (
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0">
              <span>{t("auth.newHere")}</span>
              <Link
                href="/register"
                className={`${TEXT_LINK} text-ink hover:text-signal`}
              >
                {t("auth.createAccount")}
              </Link>
            </div>
          )}
          <Link
            href="/setup"
            className={`${TEXT_LINK} w-fit text-moss hover:text-ink`}
            aria-label={t("auth.changeServer")}
          >
            {t("auth.changeServer")}
          </Link>
        </div>
      }
    >
      <form
        onSubmit={handleSubmit}
        className="flex flex-col gap-[18px]"
        noValidate
        aria-busy={pending}
      >
        {storageMigrationRequired ? (
          <p
            role="alert"
            className="yord-notice yord-notice-warn text-meta leading-[18px]"
          >
            {t("auth.encryptedRequired")}
          </p>
        ) : null}

        <Field
          label={t("auth.username")}
          htmlFor="login-username"
          appearance="underline"
        >
          <input
            id="login-username"
            name="username"
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="alice"
            required
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            className={underlineInputClass}
            disabled={pending}
          />
        </Field>

        <Field
          label={t("auth.password")}
          htmlFor="login-password"
          appearance="underline"
        >
          <div className="relative">
            <input
              id="login-password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              placeholder={t("auth.yourPassword")}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className={`${underlineInputClass} pr-14`}
              disabled={pending}
            />
            <button
              type="button"
              onClick={() => setShowPassword((value) => !value)}
              aria-label={
                showPassword ? t("common.hide") : t("common.show")
              }
              aria-pressed={showPassword}
              className="absolute inset-y-0 right-0 inline-flex min-h-11 min-w-11 items-center justify-center px-0 text-[15px] leading-5 font-medium text-moss transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
            >
              {showPassword ? t("common.hide") : t("common.show")}
            </button>
          </div>
        </Field>

        {error ? (
          <p
            id="login-error"
            role="alert"
            className="yord-notice yord-notice-danger text-meta leading-[18px]"
          >
            {error}
          </p>
        ) : null}

        <Button
          type="submit"
          variant="signal"
          size="md"
          className="min-h-[50px] w-full text-[15px]"
          disabled={pending || !username.trim() || !password}
          aria-busy={pending}
        >
          {pending ? t("auth.signingIn") : t("auth.signIn")}
        </Button>
      </form>
    </AuthShell>
  );
}
