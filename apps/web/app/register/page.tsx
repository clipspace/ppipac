"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent } from "react";
import type { StorageMode } from "@ppipac/contracts";

import { AuthShell } from "@/components/auth/auth-shell";
import { GuestOnly } from "@/components/auth/require-auth";
import { authErrorMessage, useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { PIN_MIN_LENGTH, pinStrength } from "@/lib/crypto";
import { consumeReturnTo } from "@/lib/storage";

const USERNAME_PATTERN = /^(?!\.)[A-Za-z0-9._-]+$/;

export default function RegisterPage() {
  return (
    <GuestOnly>
      <RegisterForm />
    </GuestOnly>
  );
}

function RegisterForm() {
  const { register } = useAuth();
  const router = useRouter();
  const [mode, setMode] = useState<StorageMode>("encrypted");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [pin, setPin] = useState("");
  const [pinConfirm, setPinConfirm] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const strength = useMemo(() => pinStrength(pin), [pin]);

  function validate(): string | null {
    const name = username.trim();
    if (name.length < 3 || name.length > 64) {
      return "Use a username between 3 and 64 characters.";
    }
    if (!USERNAME_PATTERN.test(name)) {
      return "Use letters, numbers, dots, dashes, or underscores. Do not start with a dot.";
    }
    if (password.length < 8) return "Use a password of at least 8 characters.";
    if (password !== passwordConfirm) return "The passwords do not match.";
    if (mode === "encrypted") {
      if (pin.length < PIN_MIN_LENGTH) {
        return `Use a vault PIN of at least ${PIN_MIN_LENGTH} characters.`;
      }
      if (pin !== pinConfirm) return "The vault PINs do not match.";
    }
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
      const result = await register({
        username: username.trim(),
        password,
        mode,
        pin: mode === "encrypted" ? pin : undefined,
      });
      const returnTo = consumeReturnTo();
      router.replace(result.locked ? "/unlock" : (returnTo ?? "/app"));
    } catch (cause) {
      setError(authErrorMessage(cause));
      setPending(false);
    }
  }

  return (
    <AuthShell
      title="Create an account"
      lede="This account lives on your ppipac server, not in a cloud service."
      aside={
        <p>
          Already have an account?{" "}
          <Link
            href="/login"
            className="font-medium text-ink underline decoration-edge underline-offset-4 hover:decoration-signal"
          >
            Sign in
          </Link>
          .
        </p>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        <Field label="Username" htmlFor="register-username">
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
        <p id="register-username-hint" className="-mt-3 text-xs leading-5 text-moss">
          3–64 characters. Letters, numbers, dots, dashes, and underscores.
        </p>

        <Field label="Password" htmlFor="register-password">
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
        <p id="register-password-hint" className="-mt-3 text-xs leading-5 text-moss">
          At least 8 characters. This is the account password, separate from the
          vault PIN.
        </p>

        <Field label="Confirm password" htmlFor="register-password-confirm">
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

        <div className="border-t border-rule pt-5">
          <p className="text-sm leading-6 text-ink">
            Choose how this server stores your messages.
          </p>
          <p className="mt-1 text-xs leading-5 text-moss">
            Encrypted mode encrypts content at rest. While the vault is unlocked,
            the server can read messages to sync them with WhatsApp. Plain mode
            does not encrypt stored content at all.
          </p>

          <fieldset className="mt-4">
            <legend className="text-xs font-semibold text-ink">Storage</legend>
            <div className="mt-2 space-y-2">
              <label
                className={`flex cursor-pointer items-start gap-3 border px-3 py-3 transition-colors ${
                  mode === "encrypted"
                    ? "border-ink bg-paper"
                    : "border-rule hover:bg-paper"
                }`}
              >
                <input
                  type="radio"
                  name="storage-mode"
                  value="encrypted"
                  checked={mode === "encrypted"}
                  onChange={() => setMode("encrypted")}
                  className="mt-1 h-4 w-4 accent-ink"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-ink">
                    Encrypted at rest
                  </span>
                  <span className="mt-0.5 block text-xs leading-5 text-moss">
                    A PIN you choose derives the key on this device. There is no
                    recovery if you lose it. The server holds the key in memory
                    while unlocked.
                  </span>
                </span>
              </label>

              <label
                className={`flex cursor-pointer items-start gap-3 border px-3 py-3 transition-colors ${
                  mode === "plain"
                    ? "border-ink bg-paper"
                    : "border-rule hover:bg-paper"
                }`}
              >
                <input
                  type="radio"
                  name="storage-mode"
                  value="plain"
                  checked={mode === "plain"}
                  onChange={() => setMode("plain")}
                  className="mt-1 h-4 w-4 accent-ink"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-ink">
                    Plain, unencrypted
                  </span>
                  <span className="mt-0.5 block text-xs leading-5 text-moss">
                    Anyone who can read the server files can read your messages.
                    No PIN is needed, and there is no vault to lock.
                  </span>
                </span>
              </label>
            </div>
          </fieldset>
        </div>

        {mode === "encrypted" ? (
          <div className="space-y-5 border-t border-rule pt-5">
            <Field label="Vault PIN" htmlFor="register-pin">
              <input
                id="register-pin"
                name="pin"
                type="password"
                autoComplete="new-password"
                required
                value={pin}
                onChange={(event) => setPin(event.target.value)}
                className={inputClass}
                aria-describedby="register-pin-strength"
              />
            </Field>

            <div id="register-pin-strength" aria-live="polite" className="-mt-3">
              <div className="flex items-center gap-2">
                <div className="flex flex-1 gap-1" aria-hidden="true">
                  {[1, 2, 3, 4].map((step) => (
                    <span
                      key={step}
                      className={`h-1 flex-1 ${
                        strength.score >= step ? "bg-ink" : "bg-rule"
                      }`}
                    />
                  ))}
                </div>
                <span className="w-20 text-right text-2xs text-moss">
                  {strength.label}
                </span>
              </div>
              <p className="mt-1 text-xs leading-5 text-moss">{strength.hint}</p>
            </div>

            <Field label="Confirm vault PIN" htmlFor="register-pin-confirm">
              <input
                id="register-pin-confirm"
                name="pin-confirm"
                type="password"
                autoComplete="new-password"
                required
                value={pinConfirm}
                onChange={(event) => setPinConfirm(event.target.value)}
                className={inputClass}
              />
            </Field>

            <p className="border-l-2 border-signal pl-3 text-xs leading-5 text-ink">
              There is no PIN recovery. If you forget it, the encrypted vault
              cannot be opened. A longer PIN or a few unrelated words is safer
              than six digits.
            </p>
          </div>
        ) : (
          <p className="border-l-2 border-signal pl-3 text-xs leading-5 text-ink">
            This account stores messages without encryption. Anyone with access
            to the server files can read them.
          </p>
        )}

        {error ? (
          <p role="alert" className="border-l-2 border-danger pl-3 text-sm leading-6 text-danger">
            {error}
          </p>
        ) : null}

        <Button
          type="submit"
          variant="primary"
          className="w-full"
          disabled={
            pending ||
            !username.trim() ||
            !password ||
            !passwordConfirm ||
            (mode === "encrypted" && (!pin || !pinConfirm))
          }
        >
          {pending
            ? mode === "encrypted"
              ? "Creating your vault…"
              : "Creating your account…"
            : "Create account"}
        </Button>
      </form>
    </AuthShell>
  );
}
