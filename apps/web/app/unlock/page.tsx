"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { AuthShell } from "@/components/auth/auth-shell";
import { LockedOnly } from "@/components/auth/require-auth";
import { authErrorMessage, useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { consumeReturnTo } from "@/lib/storage";

export default function UnlockPage() {
  return (
    <LockedOnly>
      <UnlockForm />
    </LockedOnly>
  );
}

function UnlockForm() {
  const { user, vault, unlock, logout } = useAuth();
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
      setError(authErrorMessage(cause));
      setPending(false);
    }
  }

  async function handleSignOut() {
    await logout();
    router.replace("/login");
  }

  return (
    <AuthShell
      title="Unlock"
      lede={`The vault for ${user?.username ?? "this account"} is locked. Unlock to read and send messages.`}
      aside={
        <button
          type="button"
          onClick={handleSignOut}
          className="text-sm font-medium text-ink underline decoration-edge underline-offset-4 hover:decoration-signal"
        >
          Not you? Sign out
        </button>
      }
    >
      {vault?.mode === "encrypted" ? (
        <form onSubmit={handleSubmit} className="space-y-5" noValidate>
          <Field
            label="Vault PIN"
            htmlFor="unlock-pin"
            hint="Your PIN never leaves this device. It derives the key that protects your messages."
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
            {pending ? "Unlocking…" : "Unlock"}
          </Button>

          <p className="text-xs leading-5 text-moss">
            Locking is a resting state, not a punishment. The server keeps the
            key in memory only while the vault is unlocked and drops it after
            the idle timeout.
          </p>
        </form>
      ) : (
        <div className="space-y-4">
          <p className="text-sm leading-6 text-moss">
            This tab has no encrypted vault to unlock. Sign in again to fetch it
            from the server.
          </p>
          <Button variant="primary" onClick={handleSignOut} className="w-full">
            Sign out and start again
          </Button>
        </div>
      )}
    </AuthShell>
  );
}
