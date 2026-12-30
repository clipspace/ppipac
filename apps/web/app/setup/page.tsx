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
import { Field } from "@/components/ui/field";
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

const authInputClass =
  "yord-input min-h-12 rounded-card border-edge bg-paper-raised px-3 text-message leading-[22px] focus-visible:border-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:opacity-45";

const FIELD_IDS: Record<SetupField, string> = {
  publicUrl: "setup-public-url",
  maxUsers: "setup-max-users",
  username: "setup-username",
  password: "setup-password",
  passwordConfirm: "setup-password-confirm",
  pin: "setup-pin",
  pinConfirm: "setup-pin-confirm",
};

function StepHeading({
  step,
  title,
  hint,
}: {
  step: number;
  title: string;
  hint: string;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <span
        aria-hidden="true"
        className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border border-edge text-micro font-medium text-moss tabular-nums"
      >
        {step}
      </span>
      <div className="min-w-0">
        <h2 className="yord-body font-medium text-ink">{title}</h2>
        <p className="mt-1 yord-meta text-moss">{hint}</p>
      </div>
    </div>
  );
}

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
  const [showPassword, setShowPassword] = useState(false);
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

  const steps = useMemo(
    () => [
      { step: 1, label: t("auth.serverSection") },
      { step: 2, label: t("auth.ownerAccount") },
      { step: 3, label: t("auth.storageHeading") },
    ],
    [t],
  );

  function clearFieldError(field: SetupField) {
    if (fieldError?.field === field) setFieldError(null);
    if (error) setError(null);
  }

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
      <form
        onSubmit={handleSubmit}
        className="flex flex-col gap-5 [&_label]:text-meta [&_label]:font-medium [&_label]:text-moss"
        noValidate
        aria-busy={pending}
      >
        {checkFailed ? (
          <p className="yord-notice yord-notice-signal text-meta leading-[18px]">
            {t("auth.setupCheckFailed")}
          </p>
        ) : null}

        <ol
          className="flex flex-wrap items-center gap-x-2 gap-y-1.5"
          aria-label={t("auth.setupTitle")}
        >
          {steps.map((item, index) => (
            <li key={item.step} className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-edge text-micro font-medium text-moss tabular-nums"
              >
                {item.step}
              </span>
              <span className="yord-micro text-moss">{item.label}</span>
              {index < steps.length - 1 ? (
                <span
                  aria-hidden="true"
                  className="h-px w-3 bg-rule"
                />
              ) : null}
            </li>
          ))}
        </ol>

        <section className="flex flex-col gap-[18px]">
          <StepHeading
            step={1}
            title={t("auth.serverSection")}
            hint={t("auth.serverSectionHint")}
          />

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
              onChange={(event) => {
                setPublicUrl(event.target.value);
                clearFieldError("publicUrl");
              }}
              className={authInputClass}
              disabled={pending}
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
              onChange={(event) => {
                setMaxUsers(event.target.value);
                clearFieldError("maxUsers");
              }}
              className={authInputClass}
              disabled={pending}
              aria-invalid={fieldError?.field === "maxUsers" || undefined}
              aria-describedby={
                fieldError?.field === "maxUsers"
                  ? "setup-max-users-error"
                  : "setup-max-users-hint"
              }
            />
          </Field>
        </section>

        <section className="flex flex-col gap-[18px] border-t border-rule pt-5">
          <StepHeading
            step={2}
            title={t("auth.ownerAccount")}
            hint={t("auth.ownerAccountHint")}
          />

          <Field
            label={t("auth.username")}
            htmlFor="setup-username"
            error={errorFor("username")}
            hint={t("auth.usernameHint")}
          >
            <input
              id="setup-username"
              name="username"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
              placeholder="alice"
              value={username}
              onChange={(event) => {
                setUsername(event.target.value);
                clearFieldError("username");
              }}
              className={authInputClass}
              disabled={pending}
              aria-invalid={fieldError?.field === "username" || undefined}
              aria-describedby={
                fieldError?.field === "username"
                  ? "setup-username-error"
                  : "setup-username-hint"
              }
            />
          </Field>

          <Field
            label={t("auth.password")}
            htmlFor="setup-password"
            error={errorFor("password")}
            hint={t("auth.passwordMin")}
          >
            <div className="relative">
              <input
                id="setup-password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                autoCapitalize="none"
                required
                placeholder={t("auth.passwordPlaceholder")}
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  clearFieldError("password");
                }}
                className={`${authInputClass} pr-16`}
                disabled={pending}
                aria-invalid={fieldError?.field === "password" || undefined}
                aria-describedby={
                  fieldError?.field === "password"
                    ? "setup-password-error"
                    : "setup-password-hint"
                }
              />
              <button
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                aria-label={showPassword ? t("auth.hidePassword") : t("auth.showPassword")}
                aria-pressed={showPassword}
                className="absolute inset-y-0 right-0 inline-flex min-h-11 min-w-11 items-center justify-center rounded-card px-3 text-meta font-medium text-moss transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
              >
                {showPassword ? t("common.hide") : t("common.show")}
              </button>
            </div>
          </Field>

          <Field
            label={t("auth.confirmPassword")}
            htmlFor="setup-password-confirm"
            error={errorFor("passwordConfirm")}
          >
            <div className="relative">
              <input
                id="setup-password-confirm"
                name="password-confirm"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                autoCapitalize="none"
                required
                value={passwordConfirm}
                onChange={(event) => {
                  setPasswordConfirm(event.target.value);
                  clearFieldError("passwordConfirm");
                }}
                className={`${authInputClass} pr-16`}
                disabled={pending}
                aria-invalid={fieldError?.field === "passwordConfirm" || undefined}
                aria-describedby={
                  fieldError?.field === "passwordConfirm"
                    ? "setup-password-confirm-error"
                    : undefined
                }
              />
              <button
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                aria-label={showPassword ? t("auth.hidePassword") : t("auth.showPassword")}
                aria-pressed={showPassword}
                className="absolute inset-y-0 right-0 inline-flex min-h-11 min-w-11 items-center justify-center rounded-card px-3 text-meta font-medium text-moss transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
              >
                {showPassword ? t("common.hide") : t("common.show")}
              </button>
            </div>
          </Field>
        </section>

        <StorageModeFieldset
          mode={mode}
          onChange={setMode}
          name="setup-storage-mode"
        />

        {mode === "encrypted" ? (
          <p className="yord-notice yord-notice-signal text-meta leading-[18px]">
            {t("auth.encryptedModeNote")}
          </p>
        ) : (
          <p className="yord-notice yord-notice-warn text-meta leading-[18px]">
            {t("auth.plainModeNote")}
          </p>
        )}

        {error ? (
          <p
            id="setup-error"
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
          aria-busy={pending}
        >
          {pending
            ? mode === "encrypted"
              ? t("auth.creatingOwner")
              : t("auth.creatingOwnerAccount")
            : t("auth.finishSetup")}
        </Button>

        <p className="yord-micro">{t("auth.finishSetupHint")}</p>
      </form>
    </AuthShell>
  );
}
