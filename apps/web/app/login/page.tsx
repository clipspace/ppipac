"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { AuthShell } from "@/components/auth/auth-shell";
import { GuestOnly } from "@/components/auth/require-auth";
import { useInstance } from "@/components/instance-provider";
import { authErrorMessage, useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { useI18n } from "@/lib/i18n";
import { registrationGate } from "@/lib/instance";
import { consumeReturnTo } from "@/lib/storage";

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
              className="text-primary underline underline-offset-4"
            >
              {t("auth.createAccount")}
            </Link>
            .
          </p>
        )
      }
    >
      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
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
            className={inputClass}
          />
        </Field>

        <Field label={t("auth.password")} htmlFor="login-password">
          <input
            id="login-password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className={inputClass}
          />
        </Field>

        {error ? (
          <p role="alert" className="rounded-md bg-error-container px-4 py-3 text-body-medium text-on-error-container">
            {error}
          </p>
        ) : null}

        <Button
          type="submit"
          variant="primary"
          className="w-full"
          disabled={pending || !username.trim() || !password}
        >
          {pending ? t("auth.signingIn") : t("auth.signIn")}
        </Button>
      </form>
    </AuthShell>
  );
}
