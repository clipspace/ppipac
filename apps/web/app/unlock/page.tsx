"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { AuthShell } from "@/components/auth/auth-shell";
import { LockedOnly } from "@/components/auth/require-auth";
import { authErrorMessage, useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { Field, inputClass } from "@/components/ui/field";
import { UnsentWarning } from "@/components/unsent-warning";
import { useI18n } from "@/lib/i18n";
import { unsentMessageCount } from "@/lib/outbox-store";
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
  const [confirming, setConfirming] = useState(false);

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

  async function signOut() {
    await logout();
    router.replace("/login");
  }

  /** Ask only when there is something to lose. */
  function handleSignOut() {
    if (user && unsentMessageCount(user.id) > 0) setConfirming(true);
    else void signOut();
  }

  return (
    <AuthShell
      title={t("auth.unlock")}
      lede={t("auth.unlockLede", { username: user?.username ?? "" })}
      aside={
        <button
          type="button"
          onClick={handleSignOut}
          className="text-sm font-medium text-ink underline decoration-edge underline-offset-4 hover:decoration-signal"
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
            <p role="alert" className="border-l-2 border-danger pl-3 text-sm leading-6 text-danger">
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

          <p className="text-xs leading-5 text-moss">{t("auth.lockNote")}</p>
        </form>
      ) : (
        <div className="space-y-4">
          <p className="text-sm leading-6 text-moss">{t("auth.noVault")}</p>
          <Button variant="primary" onClick={handleSignOut} className="w-full">
            {t("auth.signOutAndStartAgain")}
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title={t("settings.logoutTitle")}
        confirmLabel={t("settings.logOut")}
        onConfirm={signOut}
      >
        <UnsentWarning userId={user?.id} />
      </ConfirmDialog>
    </AuthShell>
  );
}
