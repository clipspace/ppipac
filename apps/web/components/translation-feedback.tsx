"use client";
//Co-created by ai DeepSeek V4.1 Flash 1017

import { useEffect, useState } from "react";

import { Button, buttonClass } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { inputClass } from "@/components/ui/field";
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
          className={`m3-state inline-flex min-h-8 items-center rounded-full px-2 text-label-large text-primary underline underline-offset-4 ${className}`}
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
            <Button variant="quiet" size="sm" onClick={() => setOpen(false)}>
              {t("common.cancel")}
            </Button>
            <a
              href={issueUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonClass("primary", "sm")}
              onClick={() => setOpen(false)}
            >
              {t("feedback.open")}
            </a>
          </>
        }
      >
        <div className="space-y-4">
          <label className="block space-y-1.5">
            <span className="block text-title-small text-on-surface">
              {t("feedback.key")}
            </span>
            <select
              value={key}
              onChange={(event) =>
                setKey(event.target.value as TranslationKey)
              }
              className="block min-h-14 w-full rounded-xs border border-outline bg-surface px-4 py-3.5 text-body-large text-on-surface focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset focus-visible:outline-none"
            >
              {TRANSLATION_KEYS.map((entry) => (
                <option key={entry} value={entry}>
                  {entry}
                </option>
              ))}
            </select>
          </label>

          <div className="space-y-1.5">
            <span className="block text-title-small text-on-surface">
              {t("common.currentText")}
            </span>
            <p className="rounded-md border border-outline-variant bg-surface-container-highest px-4 py-3 text-body-medium text-on-surface">
              {current || "—"}
            </p>
          </div>

          <label className="block space-y-1.5">
            <span className="block text-title-small text-on-surface">
              {t("common.suggestedTranslation")}
            </span>
            <textarea
              value={suggested}
              onChange={(event) => setSuggested(event.target.value)}
              rows={3}
              placeholder={t("feedback.suggestedPlaceholder")}
              className={inputClass}
            />
          </label>

          <p className="text-body-small text-on-surface-variant">{t("common.githubIssueNote")}</p>
        </div>
      </Modal>
    </>
  );
}
