"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

import { AuthShell } from "@/components/auth/auth-shell";
import { LockedOnly } from "@/components/auth/require-auth";
import { authErrorMessage, useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { Field, underlineInputClass } from "@/components/ui/field";
import { UnsentWarning } from "@/components/unsent-warning";
import { decideUnlockKey } from "@/lib/crypto";
import { useI18n } from "@/lib/i18n";
import { unsentMessageCount } from "@/lib/outbox-store";
import { consumeReturnTo, markServerCheckPending, readServerCheckPending } from "@/lib/storage";

function isLockoutError(cause: unknown): boolean {
  if (!cause || typeof cause !== "object") return false;
  const { status, code, message } = cause as {
    status?: unknown;
    code?: unknown;
    message?: unknown;
  };
  if (status === 429) return true;
  if (
    typeof code === "string" &&
    /rate|too_many|too many|lockout/i.test(code)
  ) {
    return true;
  }
  return (
    typeof message === "string" &&
    /too many attempts|rate limit|try again later/i.test(message)
  );
}

function useOnline(): boolean {
  const [online, setOnline] = useState(true);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  return online;
}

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
  const online = useOnline();
  const [pin, setPin] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockout, setLockout] = useState(false);
  const [hintVisible, setHintVisible] = useState(false);
  const [serverCheckPending, setServerCheckPending] = useState(false);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    setServerCheckPending(readServerCheckPending());
  }, []);

  const usesPassword = kekSource === "password";
  const secretLabel = usesPassword
    ? t("auth.accountPassword")
    : t("auth.vaultPin");
  const secretHint = usesPassword ? t("auth.passwordHint") : t("auth.pinHint");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !pin) return;
    setError(null);
    setLockout(false);
    setHintVisible(false);
    setPending(true);
    try {
      await unlock(pin);
      // Offline local unlock: keep the fact that the server still has to
      // confirm the key, and let the workspace retry on reconnect.
      markServerCheckPending(!online);
      if (!online) setServerCheckPending(true);
      const returnTo = consumeReturnTo();
      router.replace(returnTo ?? "/app");
    } catch (cause) {
      const decision = decideUnlockKey(cause);
      if (isLockoutError(cause)) {
        // The dedicated lockout alert below owns this copy; do not duplicate it
        // through the field error or the retry hint.
        setLockout(true);
        setError(null);
        setHintVisible(false);
      } else {
        setError(authErrorMessage(cause, t));
        // A transport failure is not a wrong secret; keep the lock hint quiet
        // while the offline notice explains what happened.
        setHintVisible(decision !== "keep");
      }
      setPending(false);
    }
  }

  async function signOut() {
    markServerCheckPending(false);
    await logout();
    router.replace("/login");
  }

  /** Ask only when there is something to lose. */
  function handleSignOut() {
    if (user && unsentMessageCount(user.id) > 0) setConfirming(true);
    else void signOut();
  }

  const title = usesPassword
    ? t("auth.enterPassword")
    : t("auth.enterVaultPin");
  const errorId = error ? "unlock-pin-error" : null;
  const hintId = secretHint && !error ? "unlock-pin-hint" : null;
  const describedBy =
    [hintId, errorId].filter(Boolean).join(" ") || undefined;

  return (
    <>
      <AuthShell
        letterhead={false}
        title={vault?.mode === "encrypted" ? title : t("auth.unlock")}
        aside={
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <p className="yord-body text-ink">
                {user?.username ?? t("auth.unlock")}
              </p>
              <p className="yord-micro text-moss">
                {user?.storage_mode === "encrypted"
                  ? t("auth.encrypted")
                  : t("auth.plain")}
              </p>
            </div>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex min-h-11 w-fit items-center self-start text-[15px] leading-5 font-medium text-moss transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper active:opacity-60"
            >
              {t("auth.signOutInstead")}
            </button>
          </div>
        }
      >
        {vault?.mode === "encrypted" ? (
          <form
            onSubmit={handleSubmit}
            className="flex flex-col gap-[18px]"
            noValidate
            aria-busy={pending}
          >
            <p className="yord-micro">{t("auth.keyDerivedOnDevice")}</p>

            {online && serverCheckPending ? (
              <p
                role="status"
                aria-live="polite"
                className="yord-notice yord-notice-plain"
              >
                {t("auth.serverCheckPending")}
              </p>
            ) : null}

            <Field
              label={secretLabel}
              htmlFor="unlock-pin"
              hint={secretHint}
              error={error}
              appearance="underline"
            >
              <input
                id="unlock-pin"
                name="pin"
                type="password"
                autoComplete="current-password"
                autoFocus
                required
                disabled={pending}
                value={pin}
                onChange={(event) => {
                  setPin(event.target.value);
                  if (error) setError(null);
                }}
                className={underlineInputClass}
                aria-invalid={Boolean(error)}
                aria-describedby={describedBy}
              />
            </Field>

            {lockout ? (
              <p role="alert" className="yord-notice yord-notice-signal">
                {t("newChat.errRateLimited")}
              </p>
            ) : null}

            <Button
              type="submit"
              variant="signal"
              size="md"
              className="min-h-[50px] w-full text-[15px]"
              disabled={pending || !pin}
              aria-busy={pending}
            >
              {pending ? t("auth.unlocking") : t("auth.unlock")}
            </Button>

            {!online ? (
              <p
                role="status"
                aria-live="polite"
                className="yord-notice yord-notice-plain"
              >
                {t("offline.unlockLocal")}
              </p>
            ) : null}

            {!pending && hintVisible && error && !lockout ? (
              <p className="yord-notice yord-notice-plain">
                {t("auth.lockHint")}
              </p>
            ) : null}
          </form>
        ) : (
          <div className="flex flex-col gap-4">
            <p className="yord-notice yord-notice-plain">{t("auth.noVault")}</p>
            <Button
              variant="signal"
              size="md"
              className="min-h-[50px] w-full text-[15px]"
              onClick={handleSignOut}
            >
              {t("auth.signOutAndStartAgain")}
            </Button>
          </div>
        )}
      </AuthShell>
      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title={t("settings.logoutTitle")}
        confirmLabel={t("settings.logOut")}
        onConfirm={signOut}
      >
        <UnsentWarning userId={user?.id} />
      </ConfirmDialog>
    </>
  );
}
