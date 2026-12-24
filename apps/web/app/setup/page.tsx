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
import { useI18n } from "@/lib/i18n";
import {
  canSubmitSetup,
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
  const { t } = useI18n();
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
    return <LoadingScreen label={t("auth.checkingServer")} />;
  }
  if (setupComplete) {
    return (
      <LoadingScreen label={t("auth.alreadySetUp")} />
    );
  }

  return (
    <SetupForm
      checkFailed={instanceStatus === "error"}
      initialMaxUsers={
        typeof instance?.max_users === "number" && instance.max_users > 0
          ? String(instance.max_users)
          : ""
      }
      onRefresh={refresh}
      onInstance={(next) =>
        replace({ ...next, version: instance?.version ?? "" })
      }
    />
  );
}

function SetupForm({
  checkFailed,
  initialMaxUsers,
  onRefresh,
  onInstance,
}: {
  checkFailed: boolean;
  initialMaxUsers: string;
  onRefresh: () => Promise<unknown>;
  onInstance: (next: InstanceResponse) => void;
}) {
  const { setup } = useAuth();
  const { t } = useI18n();
  const router = useRouter();
  const [publicUrl, setPublicUrl] = useState("");
  const [maxUsers, setMaxUsers] = useState(initialMaxUsers);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [mode, setMode] = useState<StorageMode>("encrypted");
  const [pending, setPending] = useState(false);
  const [fieldError, setFieldError] = useState<{
    field: SetupField;
    message: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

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
      });

      onInstance({
        setup_complete: true,
        public_url: domain.url,
        max_users: limit.value,
        user_count: 1,
        registration_open: limit.value === 0 || limit.value > 1,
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
      title={t("auth.setupTitle")}
      lede={t("auth.setupLede")}
      aside={<p>{t("auth.maxUsersHint")}</p>}
    >
      <form onSubmit={handleSubmit} className="space-y-6" noValidate>
        {checkFailed ? (
          <p className="rounded-md bg-tertiary-container px-4 py-3 text-body-small text-on-tertiary-container">
            {t("auth.setupCheckFailed")}
          </p>
        ) : null}

        <section className="space-y-5">
          <div>
            <h2 className="text-title-medium text-on-surface">
              {t("auth.serverSection")}
            </h2>
            <p className="mt-1 text-body-small text-on-surface-variant">
              {t("auth.serverSectionHint")}
            </p>
          </div>

          <Field
            label={t("auth.publicDomain")}
            htmlFor="setup-public-url"
            error={errorFor("publicUrl")}
            hint={t("auth.publicDomainHint")}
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
            label={t("auth.maxUsers")}
            htmlFor="setup-max-users"
            error={errorFor("maxUsers")}
            hint={t("auth.maxUsersHint")}
          >
            <input
              id="setup-max-users"
              name="max-users"
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              placeholder={t("auth.maxUsersPlaceholder")}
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

        <section className="space-y-5 border-t border-outline-variant pt-5">
          <div>
            <h2 className="text-title-medium text-on-surface">
              {t("auth.ownerAccount")}
            </h2>
            <p className="mt-1 text-body-small text-on-surface-variant">
              {t("auth.ownerAccountHint")}
            </p>
          </div>

          <Field label={t("auth.username")} htmlFor="setup-username" error={errorFor("username")}>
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
          <p id="setup-username-hint" className="-mt-3 text-body-small text-on-surface-variant">
            {t("auth.usernameHint")}
          </p>

          <Field
            label={t("auth.password")}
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
          <p id="setup-password-hint" className="-mt-3 text-body-small text-on-surface-variant">
            {t("auth.passwordMin")}
          </p>

          <Field
            label={t("auth.confirmPassword")}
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
          <p className="rounded-md bg-tertiary-container px-4 py-3 text-body-small text-on-tertiary-container">
            {t("auth.encryptedModeNote")}
          </p>
        ) : (
          <p className="rounded-md bg-tertiary-container px-4 py-3 text-body-small text-on-tertiary-container">
            {t("auth.plainModeNote")}
          </p>
        )}

        {error ? (
          <p
            role="alert"
            className="rounded-md bg-error-container px-4 py-3 text-body-medium text-on-error-container"
          >
            {error}
          </p>
        ) : null}

        <Button
          type="submit"
          variant="primary"
          className="w-full"
          disabled={
            !canSubmitSetup({
              pending,
              publicUrl,
              maxUsers,
              username,
              password,
              passwordConfirm,
            })
          }
        >
          {pending
            ? mode === "encrypted"
              ? t("auth.creatingOwner")
              : t("auth.creatingOwnerAccount")
            : t("auth.finishSetup")}
        </Button>

        <p className="text-body-small text-on-surface-variant">{t("auth.finishSetupHint")}</p>
      </form>
    </AuthShell>
  );
}
