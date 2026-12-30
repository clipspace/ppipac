"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { AuthShell } from "@/components/auth/auth-shell";
import { GuestOnly } from "@/components/auth/require-auth";
import { useInstance } from "@/components/instance-provider";
import { authErrorMessage, useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { useI18n } from "@/lib/i18n";
import { registrationGate } from "@/lib/instance";
import { consumeReturnTo } from "@/lib/storage";

const authInputClass =
  "yord-input min-h-12 rounded-card border-edge bg-paper-raised px-3 text-message leading-[22px] focus-visible:border-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

export default function LoginPage() {
  return (
    <GuestOnly>
      <LoginForm />
    </GuestOnly>
  );
}

function LoginForm() {
  const { login } = useAuth();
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
        registrationClosed ? (
          <p>{t("auth.registrationClosedHint")}</p>
        ) : (
          <p>
            {t("auth.newHere")}{" "}
            <Link
              href="/register"
              className="-my-3 inline-block rounded-[4px] py-3 font-medium text-signal underline decoration-signal/40 underline-offset-4 transition-colors hover:text-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
            >
              {t("auth.createAccount")}
            </Link>
            .
          </p>
        )
      }
    >
      <form
        onSubmit={handleSubmit}
        className="flex flex-col gap-[18px] [&_label]:text-meta [&_label]:font-medium [&_label]:text-moss"
        noValidate
        aria-busy={pending}
      >
        <Field label={t("auth.username")} htmlFor="login-username">
          <input
            id="login-username"
            name="username"
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            className={authInputClass}
            disabled={pending}
          />
        </Field>

        <Field label={t("auth.password")} htmlFor="login-password">
          <div className="relative">
            <input
              id="login-password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className={`${authInputClass} pr-16`}
              disabled={pending}
            />
            <button
              type="button"
              onClick={() => setShowPassword((value) => !value)}
              aria-label={showPassword ? t("common.hide") : t("common.show")}
              aria-pressed={showPassword}
              className="absolute inset-y-0 right-0 inline-flex min-h-11 min-w-11 items-center justify-center rounded-card px-3 text-meta font-medium text-moss transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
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
          variant="primary"
          size="md"
          className="w-full"
          disabled={pending || !username.trim() || !password}
          aria-busy={pending}
        >
          {pending ? t("auth.signingIn") : t("auth.signIn")}
        </Button>
      </form>
    </AuthShell>
  );
}
