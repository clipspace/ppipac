"use client";
//Co-created by ai DeepSeek V4.1 Flash 1017

import { useEffect, useId, useState } from "react";

import { Button, buttonClass } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Field, inputClass } from "@/components/ui/field";
import {
  buildTranslationIssueUrl,
  TRANSLATION_KEYS,
  useI18n,
  type TranslationKey,
} from "@/lib/i18n";

const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? "0.1.0";

interface TranslationFeedbackProps {
  /** Preselects one key; the picker still lets the reporter choose another. */
  translationKey?: TranslationKey;
  className?: string;
  variant?: "button" | "link";
}

export function TranslationFeedback({
  translationKey = "common.appTagline",
  className = "",
  variant = "link",
}: TranslationFeedbackProps) {
  const { locale, t } = useI18n();
  const id = useId();
  const keyId = `${id}-key`;
  const currentLabelId = `${id}-current-label`;
  const suggestedId = `${id}-suggested`;
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState<TranslationKey>(translationKey);
  const [suggested, setSuggested] = useState("");

  const current = t(key);

  useEffect(() => {
    if (!open) return;
    setSuggested(t(key));
  }, [key, locale, open, t]);

  const issueUrl = buildTranslationIssueUrl({
    locale,
    key,
    current,
    suggested,
    app: "web",
    version: APP_VERSION,
  });

  return (
    <>
      {variant === "button" ? (
        <Button
          variant="secondary"
          size="sm"
          className={className}
          onClick={() => setOpen(true)}
        >
          {t("common.suggestBetterTranslation")}
        </Button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={`inline-flex min-h-11 items-center text-meta text-moss underline decoration-edge underline-offset-4 transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper ${className}`}
        >
          {t("common.suggestBetterTranslation")}
        </button>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t("feedback.title")}
        description={t("feedback.description")}
        width="md"
        footer={
          <>
            <Button
              variant="quiet"
              size="sm"
              onClick={() => setOpen(false)}
              className="max-sm:flex-1"
            >
              {t("common.cancel")}
            </Button>
            <a
              href={issueUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonClass("primary", "sm", "max-sm:flex-1")}
              onClick={() => setOpen(false)}
            >
              {t("feedback.open")}
            </a>
          </>
        }
      >
        <div className="space-y-4">
          <Field htmlFor={keyId} label={t("feedback.key")}>
            <select
              id={keyId}
              value={key}
              onChange={(event) =>
                setKey(event.target.value as TranslationKey)
              }
              className={inputClass}
            >
              {TRANSLATION_KEYS.map((entry) => (
                <option key={entry} value={entry}>
                  {entry}
                </option>
              ))}
            </select>
          </Field>

          <div className="space-y-1.5">
            <span id={currentLabelId} className="yord-label block">
              {t("common.currentText")}
            </span>
            <p
              aria-labelledby={currentLabelId}
              className="min-h-12 rounded-control border border-rule bg-paper-sunk px-3 py-2.5 text-base leading-6 text-ink"
            >
              {current || "—"}
            </p>
          </div>

          <Field htmlFor={suggestedId} label={t("common.suggestedTranslation")}>
            <textarea
              id={suggestedId}
              value={suggested}
              onChange={(event) => setSuggested(event.target.value)}
              rows={3}
              placeholder={t("feedback.suggestedPlaceholder")}
              className={`${inputClass} min-h-[6.5rem] resize-y`}
            />
          </Field>

          <p className="yord-notice yord-notice-plain">
            {t("common.githubIssueNote")}
          </p>
        </div>
      </Modal>
    </>
  );
}
