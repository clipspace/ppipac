"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { AuthShell } from "@/components/auth/auth-shell";
import { LockedOnly } from "@/components/auth/require-auth";
import { authErrorMessage, useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { useI18n } from "@/lib/i18n";
import { consumeReturnTo } from "@/lib/storage";

export default function UnlockPage() {
  return (
    <LockedOnly>
      <UnlockForm />
    </LockedOnly>
  );
}

function UnlockForm() {
  const { user, vault, unlock, logout, kekSource } = useAuth();
  const { t } = useI18n();
  const router = useRouter();
  const [pin, setPin] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !pin) return;
    setError(null);
    setPending(true);
    try {
      await unlock(pin);
      const returnTo = consumeReturnTo();
      router.replace(returnTo ?? "/app");
    } catch (cause) {
      setError(authErrorMessage(cause, t));
      setPending(false);
    }
  }

  async function handleSignOut() {
    await logout();
    router.replace("/login");
  }

  return (
    <AuthShell
      title={t("auth.unlock")}
      lede={t("auth.unlockLede", { username: user?.username ?? "" })}
      aside={
        <button
          type="button"
          onClick={handleSignOut}
          className="text-body-medium text-primary underline underline-offset-4"
        >
          {t("auth.notYou")}
        </button>
      }
    >
      {vault?.mode === "encrypted" ? (
        <form onSubmit={handleSubmit} className="space-y-5" noValidate>
          <Field
            label={
              kekSource === "password"
                ? t("auth.accountPassword")
                : t("auth.vaultPin")
            }
            htmlFor="unlock-pin"
            hint={
              kekSource === "password"
                ? t("auth.passwordHint")
                : t("auth.pinHint")
            }
          >
            <input
              id="unlock-pin"
              name="pin"
              type="password"
              autoComplete="current-password"
              autoFocus
              required
              value={pin}
              onChange={(event) => setPin(event.target.value)}
              className={inputClass}
              aria-describedby="unlock-pin-hint"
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
            disabled={pending || !pin}
          >
            {pending ? t("auth.unlocking") : t("auth.unlock")}
          </Button>

          <p className="text-body-small text-on-surface-variant">{t("auth.lockNote")}</p>
        </form>
      ) : (
        <div className="space-y-4">
          <p className="text-body-medium text-on-surface-variant">{t("auth.noVault")}</p>
          <Button variant="primary" onClick={handleSignOut} className="w-full">
            {t("auth.signOutAndStartAgain")}
          </Button>
        </div>
      )}
    </AuthShell>
  );
}
