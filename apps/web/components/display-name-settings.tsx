"use client";
//Co-created by ai DeepSeek V4.1 Flash 1017
//Co-created by ai DeepSeek V4.1 Flash 1214

import { useEffect, useState, type FormEvent } from "react";

import { useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { isApiError } from "@/lib/api";
import {
  displayNameErrorKey,
  displayNameInput,
  displayNameTooLong,
} from "@/lib/display-name";
import { useI18n } from "@/lib/i18n";

/** The name other people see. The username below it never changes. */
export function DisplayNameSettings() {
  const { user, updateDisplayName } = useAuth();
  const { t } = useI18n();
  const saved = user?.display_name ?? "";
  const [value, setValue] = useState(saved);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  // Follow a change made in another session.
  useEffect(() => setValue(saved), [saved]);

  const next = displayNameInput(value);
  const unchanged = (next ?? "") === saved;
  const tooLong = displayNameTooLong(value);
  const shownError = tooLong ? t("profile.invalid") : error;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || unchanged) return;
    setDone(false);
    if (tooLong) {
      setError(t("profile.invalid"));
      return;
    }
    setPending(true);
    setError(null);
    try {
      const updated = await updateDisplayName(next);
      setValue(updated.display_name ?? "");
      setDone(true);
    } catch (cause) {
      const key = isApiError(cause) ? displayNameErrorKey(cause.code) : null;
      setError(t(key ?? "profile.failed"));
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      className="mt-3 max-w-sm space-y-3"
      onSubmit={handleSubmit}
      aria-busy={pending || undefined}
    >
      <div className="space-y-1.5">
        <label htmlFor="display-name" className="yord-label block">
          {t("profile.displayName")}
        </label>
        <input
          id="display-name"
          value={value}
          disabled={pending}
          onChange={(event) => {
            setValue(event.target.value);
            setDone(false);
            setError(null);
          }}
          placeholder={user?.username ?? ""}
          autoComplete="nickname"
          aria-invalid={shownError ? true : undefined}
          aria-describedby={
            shownError ? "display-name-error" : "display-name-hint"
          }
          className="yord-input disabled:cursor-not-allowed disabled:opacity-45"
        />
        {shownError ? (
          <p
            id="display-name-error"
            role="alert"
            className="text-micro leading-[0.95rem] text-danger"
          >
            {shownError}
          </p>
        ) : (
          <p id="display-name-hint" className="yord-meta">
            {t("profile.hint")}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="submit"
          variant="primary"
          size="md"
          disabled={pending || unchanged || tooLong}
          className="w-full sm:w-auto sm:min-w-36"
        >
          {t("profile.save")}
        </Button>
        <p className="yord-meta" role="status">
          {done ? t("profile.saved") : null}
        </p>
      </div>
    </form>
  );
}
