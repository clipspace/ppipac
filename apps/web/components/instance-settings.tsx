"use client";

import { useState, type FormEvent } from "react";

import { useInstance } from "@/components/instance-provider";
import { useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { api, isApiError } from "@/lib/api";
import {
  normalizePublicUrl,
  parseMaxUsers,
  userRole,
  type InstanceResponse,
} from "@/lib/instance";

/**
 * Owner-only instance controls. Older sessions may not carry `role`, so a
 * missing role is treated as "not the owner" rather than guessed.
 */
export function InstanceSettings() {
  const { user } = useAuth();
  const { instance, status, refresh, replace } = useInstance();

  if (userRole(user) !== "owner") return null;

  return (
    <section className="space-y-3 py-6" aria-labelledby="instance-settings-title">
      <div>
        <h2 id="instance-settings-title" className="yord-section">
          Instance
        </h2>
        <p className="mt-1 text-[13px] leading-[18.2px] text-moss">
          These controls are visible only to the owner account.
        </p>
      </div>

      {instance ? (
        <InstanceForm instance={instance} onSaved={replace} />
      ) : status === "loading" ? (
        <p className="text-[13px] leading-[18.2px] text-moss" aria-live="polite">
          Reading this server&apos;s settings…
        </p>
      ) : (
        <div className="space-y-3">
          <p role="alert" className="yord-notice yord-notice-danger">
            The instance settings could not be read. The server may be
            unreachable.
          </p>
          <Button variant="secondary" size="sm" onClick={() => void refresh()}>
            Try again
          </Button>
        </div>
      )}
    </section>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
      <dt className="text-[13px] leading-[18px] text-moss">{label}</dt>
      <dd className="text-right text-[15px] leading-[21px] text-ink tabular-nums">
        {value}
      </dd>
    </div>
  );
}

function InstanceForm({
  instance,
  onSaved,
}: {
  instance: InstanceResponse;
  onSaved: (next: InstanceResponse) => void;
}) {
  const [publicUrl, setPublicUrl] = useState(instance.public_url ?? "");
  const [maxUsers, setMaxUsers] = useState(
    instance.max_users === 0 ? "" : String(instance.max_users),
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{
    publicUrl?: string;
    maxUsers?: string;
  }>({});

  const registrationLabel = instance.registration_open ? "Open" : "Closed";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const domain = normalizePublicUrl(publicUrl);
    const limit = parseMaxUsers(maxUsers);
    if (!domain.ok || !limit.ok) {
      setFieldErrors({
        publicUrl: domain.ok ? undefined : domain.message,
        maxUsers: limit.ok ? undefined : limit.message,
      });
      setSuccess(null);
      setError(null);
      return;
    }

    setFieldErrors({});
    setError(null);
    setSuccess(null);
    setPending(true);

    try {
      const next = await api.updateInstance({
        public_url: domain.url,
        max_users: limit.value,
      });
      onSaved(next);
      setPublicUrl(next.public_url ?? domain.url);
      setMaxUsers(next.max_users === 0 ? "" : String(next.max_users));
      setSuccess(
        next.max_users === 0
          ? "Saved. New accounts can register without a limit."
          : next.registration_open
            ? "Saved. New accounts can register up to the limit."
            : next.user_count >= next.max_users
              ? "Saved. The limit is at the current account count, so registration is closed. No accounts were removed."
              : "Saved. Registration is currently closed. No accounts were removed.",
      );
    } catch (cause) {
      setError(updateErrorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-4">
      <dl className="divide-y divide-rule border-y border-rule">
        <InfoRow
          label="Accounts"
          value={
            instance.max_users === 0
              ? `${instance.user_count} (unlimited)`
              : `${instance.user_count} of ${instance.max_users}`
          }
        />
        <InfoRow label="Registration" value={registrationLabel} />
        {instance.version ? (
          <InfoRow label="Server version" value={instance.version} />
        ) : null}
      </dl>

      <p className="text-[13px] leading-[18.2px] text-moss">
        Leave the limit empty or 0 for unlimited accounts. A positive limit
        blocks new registrations once the account count reaches it; lowering
        it never removes anyone.
      </p>

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <Field
          label="Public domain"
          htmlFor="instance-public-url"
          error={fieldErrors.publicUrl ?? null}
          hint="The address people use to reach this server. WhatsApp pairing and message links use it."
        >
          <input
            id="instance-public-url"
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
            aria-invalid={Boolean(fieldErrors.publicUrl) || undefined}
            aria-describedby={
              fieldErrors.publicUrl
                ? "instance-public-url-error"
                : "instance-public-url-hint"
            }
          />
        </Field>

        <Field
          label="Max users"
          htmlFor="instance-max-users"
          error={fieldErrors.maxUsers ?? null}
          hint="Optional. Leave empty or 0 for unlimited. The owner counts as one account."
        >
          <input
            id="instance-max-users"
            name="max-users"
            type="number"
            inputMode="numeric"
            min={0}
            step={1}
            placeholder="Unlimited"
            value={maxUsers}
            onChange={(event) => setMaxUsers(event.target.value)}
            className={inputClass}
            aria-invalid={Boolean(fieldErrors.maxUsers) || undefined}
            aria-describedby={
              fieldErrors.maxUsers
                ? "instance-max-users-error"
                : "instance-max-users-hint"
            }
          />
        </Field>

        {success ? (
          <p role="status" className="yord-notice">
            {success}
          </p>
        ) : null}

        {error ? (
          <p role="alert" className="yord-notice yord-notice-danger">
            {error}
          </p>
        ) : null}

        <Button
          type="submit"
          variant="primary"
          className="w-full sm:w-auto"
          disabled={pending || !publicUrl.trim()}
        >
          {pending ? "Saving instance settings…" : "Save instance settings"}
        </Button>
      </form>
    </div>
  );
}

function updateErrorMessage(error: unknown): string {
  if (isApiError(error)) {
    if (error.status === 403) {
      return "Only the owner account can change instance settings.";
    }
    if (error.status === 400) {
      return error.message || "Check the public domain and the user limit.";
    }
    return error.displayMessage;
  }
  if (error instanceof Error) return error.message;
  return "The instance settings were not saved. Try again.";
}
