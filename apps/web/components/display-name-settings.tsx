"use client";

import { useEffect, useState, type FormEvent } from "react";

import { useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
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

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || unchanged) return;
    setDone(false);
    if (displayNameTooLong(value)) {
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
    <form className="mt-3 max-w-sm space-y-3" onSubmit={handleSubmit}>
      <Field
        label={t("profile.displayName")}
        htmlFor="display-name"
        error={error}
      >
        <input
          id="display-name"
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            setDone(false);
            setError(null);
          }}
          placeholder={user?.username ?? ""}
          autoComplete="nickname"
          className={inputClass}
          aria-describedby="display-name-hint"
        />
      </Field>
      <p id="display-name-hint" className="text-xs leading-5 text-moss">
        {t("profile.hint")}
      </p>
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" disabled={pending || unchanged}>
          {t("profile.save")}
        </Button>
        <p className="text-xs text-moss" role="status">
          {done ? t("profile.saved") : null}
        </p>
      </div>
    </form>
  );
}
