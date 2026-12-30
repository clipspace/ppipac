"use client";

import { useEffect, useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Field, inputClass } from "@/components/ui/field";
import { SendIcon } from "@/components/ui/icons";
import { SettingsActionRow } from "@/components/settings-hub";
import { useI18n } from "@/lib/i18n";

export const FEEDBACK_EMAIL = "jachym@solta.tech";
const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? "0.1.0";

function platformLabel(): string {
  if (typeof navigator === "undefined") return "Web";
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return "Web · Android";
  if (/iPhone|iPad|iPod/i.test(ua)) return "Web · iOS";
  if (/Windows/i.test(ua)) return "Web · Windows";
  if (/Macintosh|Mac OS X/i.test(ua)) return "Web · macOS";
  if (/Linux/i.test(ua)) return "Web · Linux";
  return "Web";
}

function feedbackContextLine(): string {
  return `ppipac ${APP_VERSION} · ${platformLabel()}`;
}

function feedbackBody(message: string): string {
  return `${message.trim()}\n\n---\n${feedbackContextLine()}`;
}

function buildFeedbackMailto(message: string): string | null {
  if (!message.trim()) return null;
  const subject = encodeURIComponent(`ppipac feedback — v${APP_VERSION}`);
  const body = encodeURIComponent(feedbackBody(message));
  return `mailto:${FEEDBACK_EMAIL}?subject=${subject}&body=${body}`;
}

function feedbackClipboardText(message: string): string {
  return `${feedbackBody(message)}\n\nTo: ${FEEDBACK_EMAIL}`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the selection-based copy below.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "0";
    area.style.left = "-9999px";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

/**
 * Browsers cannot inspect installed mail handlers, so watch whether the page
 * loses focus after handing over the mailto: URL; if it never does, fall back
 * to the mobile no-mail-app copy with the copy action still available.
 */
function openFeedbackMailto(
  url: string,
  onResult: (opened: boolean) => void,
): void {
  if (typeof window === "undefined") {
    onResult(false);
    return;
  }
  let settled = false;
  let timer: number | null = null;
  const onBlur = () => finish(true);
  function finish(opened: boolean) {
    if (settled) return;
    settled = true;
    window.removeEventListener("blur", onBlur);
    if (timer !== null) window.clearTimeout(timer);
    onResult(opened);
  }
  window.addEventListener("blur", onBlur, { once: true });
  try {
    window.location.href = url;
  } catch {
    finish(false);
    return;
  }
  timer = window.setTimeout(() => finish(!document.hasFocus()), 900);
}

/** Settings -> Feedback: a message sheet with mailto: and clipboard fallback. */
export function SettingsFeedbackSection() {
  const { t } = useI18n();
  const messageId = useId();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const ready = message.trim().length > 0;
  const context = feedbackContextLine();

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  function closeSheet() {
    setError(null);
    setCopied(false);
    setOpen(false);
  }

  function openMail() {
    if (!ready) return;
    setError(null);
    setCopied(false);
    const url = buildFeedbackMailto(message);
    if (!url) return;
    openFeedbackMailto(url, (opened) => {
      if (opened) {
        setMessage("");
        closeSheet();
        return;
      }
      setError(
        t("settings.feedback.noMailApp", { email: FEEDBACK_EMAIL }),
      );
    });
  }

  async function copyMessage() {
    if (!ready) return;
    setError(null);
    const ok = await copyText(feedbackClipboardText(message));
    if (ok) {
      setCopied(true);
      return;
    }
    setCopied(false);
    setError(
      t("settings.feedback.copyFailed", { email: FEEDBACK_EMAIL }),
    );
  }

  return (
    <div className="space-y-3">
      <div className="yord-row-list">
        <SettingsActionRow
          label={t("settings.feedback.send")}
          subtitle={t("settings.feedback.email", { email: FEEDBACK_EMAIL })}
          icon={<SendIcon className="h-5 w-5" />}
          ariaHasPopup="dialog"
          onPress={() => {
            setError(null);
            setCopied(false);
            setOpen(true);
          }}
        />
      </div>
      <p className="yord-meta">{t("settings.feedback.note")}</p>

      <Modal
        open={open}
        onClose={closeSheet}
        title={t("settings.feedback.send")}
        description={t("settings.feedback.sheetBody")}
        footer={
          <>
            <Button
              variant="quiet"
              size="sm"
              onClick={closeSheet}
              className="max-sm:w-full sm:mr-auto"
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void copyMessage()}
              disabled={!ready}
              className="max-sm:w-full"
            >
              {t("settings.feedback.copyMessage")}
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={openMail}
              disabled={!ready}
              className="max-sm:w-full"
            >
              {t("settings.feedback.openMail")}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field
            label={t("settings.feedback.yourMessage")}
            htmlFor={messageId}
          >
            <textarea
              id={messageId}
              value={message}
              onChange={(event) => {
                setMessage(event.target.value);
                setError(null);
                setCopied(false);
              }}
              placeholder={t("settings.feedback.placeholder")}
              rows={5}
              className={`${inputClass} min-h-32 resize-y`}
            />
          </Field>

          <div className="space-y-1 rounded-card border border-rule bg-paper-raised p-3">
            <p className="yord-micro">{t("settings.feedback.included")}</p>
            <p className="yord-micro break-words text-moss select-all">
              {context}
            </p>
          </div>

          {error ? (
            <p role="alert" className="yord-notice yord-notice-danger">
              {error}
            </p>
          ) : null}

          {copied ? (
            <p role="status" className="text-micro leading-[0.95rem] text-success">
              {t("settings.feedback.copied", { email: FEEDBACK_EMAIL })}
            </p>
          ) : !ready ? (
            <p className="yord-micro">{t("settings.feedback.writeFirst")}</p>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}
