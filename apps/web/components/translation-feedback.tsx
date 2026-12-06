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
          className={`text-xs text-moss underline decoration-edge underline-offset-4 hover:text-ink ${className}`}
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
            <span className="block text-xs font-semibold text-ink">
              {t("feedback.key")}
            </span>
            <select
              value={key}
              onChange={(event) =>
                setKey(event.target.value as TranslationKey)
              }
              className="block w-full rounded-control border border-edge bg-paper-raised px-3 py-2.5 text-sm text-ink focus-visible:border-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
            >
              {TRANSLATION_KEYS.map((entry) => (
                <option key={entry} value={entry}>
                  {entry}
                </option>
              ))}
            </select>
          </label>

          <div className="space-y-1.5">
            <span className="block text-xs font-semibold text-ink">
              {t("common.currentText")}
            </span>
            <p className="rounded-control border border-rule bg-paper-sunk px-3 py-2 text-sm leading-6 text-ink">
              {current || "—"}
            </p>
          </div>

          <label className="block space-y-1.5">
            <span className="block text-xs font-semibold text-ink">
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

          <p className="text-xs leading-5 text-moss">{t("common.githubIssueNote")}</p>
        </div>
      </Modal>
    </>
  );
}
