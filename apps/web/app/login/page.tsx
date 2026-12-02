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
import {
  REGISTRATION_CLOSED_MESSAGE,
  registrationGate,
} from "@/lib/instance";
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
      setError(authErrorMessage(cause));
      setPending(false);
    }
  }

  return (
    <AuthShell
      title="Sign in"
      lede="Use the account password for this ppipac server."
      aside={
        registrationClosed ? (
          <p>{REGISTRATION_CLOSED_MESSAGE}</p>
        ) : (
          <p>
            New here?{" "}
            <Link
              href="/register"
              className="font-medium text-ink underline decoration-edge underline-offset-4 hover:decoration-signal"
            >
              Create an account
            </Link>
            .
          </p>
        )
      }
    >
      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        <Field label="Username" htmlFor="login-username">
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

        <Field label="Password" htmlFor="login-password">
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
          <p role="alert" className="border-l-2 border-danger pl-3 text-sm leading-6 text-danger">
            {error}
          </p>
        ) : null}

        <Button
          type="submit"
          variant="primary"
          className="w-full"
          disabled={pending || !username.trim() || !password}
        >
          {pending ? "Signing in…" : "Sign in"}
        </Button>
      </form>
    </AuthShell>
  );
}
