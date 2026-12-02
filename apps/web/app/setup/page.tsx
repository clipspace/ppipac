"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { StorageMode } from "@ppipac/contracts";

import { AuthShell } from "@/components/auth/auth-shell";
import { StorageModeFieldset } from "@/components/auth/storage-mode-fieldset";
import { LoadingScreen } from "@/components/loading-screen";
import { useInstance } from "@/components/instance-provider";
import { useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { isApiError } from "@/lib/api";
import { pinStrength } from "@/lib/crypto";
import {
  normalizePublicUrl,
  parseMaxUsers,
  setupErrorMessage,
  validateSetupForm,
  type InstanceResponse,
  type SetupField,
} from "@/lib/instance";

const FIELD_IDS: Record<SetupField, string> = {
  publicUrl: "setup-public-url",
  maxUsers: "setup-max-users",
  username: "setup-username",
  password: "setup-password",
  passwordConfirm: "setup-password-confirm",
  pin: "setup-pin",
  pinConfirm: "setup-pin-confirm",
};

export default function SetupPage() {
  const { status } = useAuth();
  const {
    instance,
    status: instanceStatus,
    refresh,
    replace,
  } = useInstance();
  const router = useRouter();

  const setupComplete = instance?.setup_complete === true;

  useEffect(() => {
    if (!setupComplete) return;
    if (status === "unlocked") router.replace("/app");
    else if (status === "locked") router.replace("/unlock");
    else if (status === "signedOut") router.replace("/login");
  }, [setupComplete, status, router]);

  if (status === "loading" || (instanceStatus === "loading" && !instance)) {
    return <LoadingScreen label="Checking this server…" />;
  }
  if (setupComplete) {
    return (
      <LoadingScreen label="This server is already set up. Taking you to sign in…" />
    );
  }

  return (
    <SetupForm
      checkFailed={instanceStatus === "error"}
      onRefresh={refresh}
      onInstance={(next) =>
        replace({ ...next, version: instance?.version ?? "" })
      }
    />
  );
}

function SetupForm({
  checkFailed,
  onRefresh,
  onInstance,
}: {
  checkFailed: boolean;
  onRefresh: () => Promise<unknown>;
  onInstance: (next: InstanceResponse) => void;
}) {
  const { setup } = useAuth();
  const router = useRouter();
  const [publicUrl, setPublicUrl] = useState("");
  const [maxUsers, setMaxUsers] = useState("1");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [mode, setMode] = useState<StorageMode>("encrypted");
  const [pin, setPin] = useState("");
  const [pinConfirm, setPinConfirm] = useState("");
  const [pending, setPending] = useState(false);
  const [fieldError, setFieldError] = useState<{
    field: SetupField;
    message: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const strength = useMemo(() => pinStrength(pin), [pin]);

  // The browser address is the best default, but only after hydration so the
  // server-rendered markup and the first client render agree.
  useEffect(() => {
    setPublicUrl((current) => {
      if (current) return current;
      if (typeof window === "undefined") return current;
      return window.location.origin;
    });
  }, []);

  const errorFor = (field: SetupField) =>
    fieldError?.field === field ? fieldError.message : null;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const problem = validateSetupForm({
      publicUrl,
      maxUsers,
      username,
      password,
      passwordConfirm,
      mode,
      pin,
      pinConfirm,
    });
    if (problem) {
      setError(null);
      setFieldError(problem);
      document.getElementById(FIELD_IDS[problem.field])?.focus();
      return;
    }

    const domain = normalizePublicUrl(publicUrl);
    const limit = parseMaxUsers(maxUsers);
    if (!domain.ok || !limit.ok) return;

    setFieldError(null);
    setError(null);
    setPending(true);

    try {
      const result = await setup({
        publicUrl: domain.url,
        maxUsers: limit.value,
        username: username.trim(),
        password,
        mode,
        pin: mode === "encrypted" ? pin : undefined,
      });

      onInstance({
        setup_complete: true,
        public_url: domain.url,
        max_users: limit.value,
        user_count: 1,
        registration_open: limit.value > 1,
        version: "",
      });
      void onRefresh();

      router.replace(result.locked ? "/unlock" : "/app");
    } catch (cause) {
      setError(setupErrorMessage(cause));
      setPending(false);
      if (isApiError(cause) && cause.status === 409) {
        void onRefresh();
      }
    }
  }

  return (
    <AuthShell
      title="Set up ppipac"
      lede="This server has no accounts yet. Create the owner account to finish setting it up."
      aside={
        <p>
          The first account is the owner. It can change the public address and
          the user limit later from Settings.
        </p>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-6" noValidate>
        {checkFailed ? (
          <p className="border-l-2 border-signal pl-3 text-xs leading-5 text-ink">
            The server could not be reached to check whether it is already set
            up. You can still try; if setup is already finished, the form will
            say so.
          </p>
        ) : null}

        <section className="space-y-5">
          <div>
            <h2 className="text-sm font-semibold text-ink">This server</h2>
            <p className="mt-1 text-xs leading-5 text-moss">
              Where people reach it, and how many accounts it accepts.
            </p>
          </div>

          <Field
            label="Public domain"
            htmlFor="setup-public-url"
            error={errorFor("publicUrl")}
            hint="The address people use to reach this ppipac server. WhatsApp pairing and message links use it. Usually the address in your browser."
          >
            <input
              id="setup-public-url"
              name="public-url"
              type="url"
              inputMode="url"
              autoComplete="url"
              autoCapitalize="none"
              spellCheck={false}
              required
              placeholder="https://chat.example.com"
              value={publicUrl}
              onChange={(event) => setPublicUrl(event.target.value)}
              className={inputClass}
              aria-invalid={fieldError?.field === "publicUrl" || undefined}
              aria-describedby={
                fieldError?.field === "publicUrl"
                  ? "setup-public-url-error"
                  : "setup-public-url-hint"
              }
            />
          </Field>

          <Field
            label="Max users"
            htmlFor="setup-max-users"
            error={errorFor("maxUsers")}
            hint="The first account is the owner and can raise this limit later."
          >
            <input
              id="setup-max-users"
              name="max-users"
              type="number"
              inputMode="numeric"
              min={1}
              max={1000}
              step={1}
              required
              value={maxUsers}
              onChange={(event) => setMaxUsers(event.target.value)}
              className={inputClass}
              aria-invalid={fieldError?.field === "maxUsers" || undefined}
              aria-describedby={
                fieldError?.field === "maxUsers"
                  ? "setup-max-users-error"
                  : "setup-max-users-hint"
              }
            />
          </Field>
        </section>

        <section className="space-y-5 border-t border-rule pt-5">
          <div>
            <h2 className="text-sm font-semibold text-ink">Owner account</h2>
            <p className="mt-1 text-xs leading-5 text-moss">
              Use a password for signing in. This is separate from the vault
              PIN.
            </p>
          </div>

          <Field label="Username" htmlFor="setup-username" error={errorFor("username")}>
            <input
              id="setup-username"
              name="username"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              className={inputClass}
              aria-invalid={fieldError?.field === "username" || undefined}
              aria-describedby={`setup-username-hint${
                fieldError?.field === "username" ? " setup-username-error" : ""
              }`}
            />
          </Field>
          <p id="setup-username-hint" className="-mt-3 text-xs leading-5 text-moss">
            3–64 characters. Letters, numbers, dots, dashes, and underscores.
          </p>

          <Field
            label="Password"
            htmlFor="setup-password"
            error={errorFor("password")}
          >
            <input
              id="setup-password"
              name="password"
              type="password"
              autoComplete="new-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className={inputClass}
              aria-invalid={fieldError?.field === "password" || undefined}
              aria-describedby={`setup-password-hint${
                fieldError?.field === "password" ? " setup-password-error" : ""
              }`}
            />
          </Field>
          <p id="setup-password-hint" className="-mt-3 text-xs leading-5 text-moss">
            At least 8 characters.
          </p>

          <Field
            label="Confirm password"
            htmlFor="setup-password-confirm"
            error={errorFor("passwordConfirm")}
          >
            <input
              id="setup-password-confirm"
              name="password-confirm"
              type="password"
              autoComplete="new-password"
              required
              value={passwordConfirm}
              onChange={(event) => setPasswordConfirm(event.target.value)}
              className={inputClass}
              aria-invalid={fieldError?.field === "passwordConfirm" || undefined}
              aria-describedby={
                fieldError?.field === "passwordConfirm"
                  ? "setup-password-confirm-error"
                  : undefined
              }
            />
          </Field>
        </section>

        <StorageModeFieldset
          mode={mode}
          onChange={setMode}
          name="setup-storage-mode"
        />

        {mode === "encrypted" ? (
          <div className="space-y-5 border-t border-rule pt-5">
            <Field
              label="Vault PIN"
              htmlFor="setup-pin"
              error={errorFor("pin")}
            >
              <input
                id="setup-pin"
                name="pin"
                type="password"
                autoComplete="new-password"
                required
                value={pin}
                onChange={(event) => setPin(event.target.value)}
                className={inputClass}
                aria-invalid={fieldError?.field === "pin" || undefined}
                aria-describedby={
                  fieldError?.field === "pin"
                    ? "setup-pin-strength setup-pin-error"
                    : "setup-pin-strength"
                }
              />
            </Field>

            <div id="setup-pin-strength" aria-live="polite" className="-mt-3">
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

            <Field
              label="Confirm vault PIN"
              htmlFor="setup-pin-confirm"
              error={errorFor("pinConfirm")}
            >
              <input
                id="setup-pin-confirm"
                name="pin-confirm"
                type="password"
                autoComplete="new-password"
                required
                value={pinConfirm}
                onChange={(event) => setPinConfirm(event.target.value)}
                className={inputClass}
                aria-invalid={fieldError?.field === "pinConfirm" || undefined}
                aria-describedby={
                  fieldError?.field === "pinConfirm"
                    ? "setup-pin-confirm-error"
                    : undefined
                }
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
          <p
            role="alert"
            className="border-l-2 border-danger pl-3 text-sm leading-6 text-danger"
          >
            {error}
          </p>
        ) : null}

        <Button
          type="submit"
          variant="primary"
          className="w-full"
          disabled={
            pending ||
            !publicUrl.trim() ||
            !maxUsers.trim() ||
            !username.trim() ||
            !password ||
            !passwordConfirm ||
            (mode === "encrypted" && (!pin || !pinConfirm))
          }
        >
          {pending
            ? mode === "encrypted"
              ? "Creating the owner and vault…"
              : "Creating the owner account…"
            : "Finish setup"}
        </Button>

        <p className="text-xs leading-5 text-moss">
          If this page says the server is already set up, someone finished setup
          first. Sign in with that account instead.
        </p>
      </form>
    </AuthShell>
  );
}
