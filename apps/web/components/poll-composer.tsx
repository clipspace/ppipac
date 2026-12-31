"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Modal } from "@/components/ui/dialog";
import { CheckIcon, CloseIcon, PlusIcon } from "@/components/ui/icons";
import type { Capabilities, ChatSource, PollCreateRequest } from "@/lib/beta";
import { SOURCE_LABELS, pollKindCopy } from "@/lib/capabilities";
import { useI18n } from "@/lib/i18n";
import {
  MAX_POLL_OPTION,
  MAX_POLL_OPTIONS,
  MAX_POLL_QUESTION,
  MIN_POLL_OPTIONS,
  canAddPollOption,
  canRemovePollOption,
  newPollDraft,
  pollDraftErrorKey,
  pollDraftSupportsExpiry,
  validatePollDraft,
  type PollDraftErrors,
} from "@/lib/polls";

const underlineInputClass =
  "block min-h-11 w-full border-0 border-b border-edge bg-transparent px-0 py-2.5 text-base leading-[22px] text-ink transition-colors placeholder:text-moss focus-visible:border-signal focus-visible:outline-none aria-invalid:border-danger";

interface PollComposerProps {
  open: boolean;
  onClose: () => void;
  source: ChatSource;
  capabilities: Capabilities;
  onCreate: (request: PollCreateRequest) => Promise<void>;
}

export function PollComposer({
  open,
  onClose,
  source,
  capabilities,
  onCreate,
}: PollComposerProps) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(newPollDraft);
  const [errors, setErrors] = useState<PollDraftErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [focusOption, setFocusOption] = useState<number | null>(null);
  const optionRefs = useRef<Array<HTMLInputElement | null>>([]);
  const baseId = useId();
  const kind = pollKindCopy(capabilities, source);
  const sourceLabel = SOURCE_LABELS[source];
  const kindLabel = kind.native ? t("poll.statusNative") : t("poll.statusLocal");
  const kindDescription = kind.native
    ? t("pollComposer.nativeKindDetail", { source: sourceLabel })
    : t("pollComposer.localKindDetail");
  const kindDetail = kind.native
    ? t("pollComposer.nativeNote", { source: sourceLabel })
    : t("pollComposer.localNote");
  // WhatsApp's native poll wire has no expiry field (and sources without
  // expiry hide it too), so the composer never offers or sends one there.
  const showExpiry = pollDraftSupportsExpiry({
    source,
    capabilities,
    native: kind.native,
  });
  const translateError = (raw?: string): string | undefined => {
    if (!raw) return undefined;
    const key = pollDraftErrorKey(raw);
    return key ? t(key) : raw;
  };

  useEffect(() => {
    if (!open) return;
    setDraft(newPollDraft());
    setErrors({});
    setFormError(null);
    setPending(false);
    setFocusOption(null);
  }, [open]);

  useEffect(() => {
    if (focusOption === null) return;
    optionRefs.current[focusOption]?.focus();
    setFocusOption(null);
  }, [focusOption, draft.options.length]);

  function updateOption(index: number, value: string) {
    setDraft((current) => {
      const options = [...current.options];
      options[index] = value;
      return { ...current, options };
    });
  }

  function addOption() {
    if (!canAddPollOption(draft)) return;
    const nextIndex = draft.options.length;
    setDraft((current) =>
      canAddPollOption(current)
        ? { ...current, options: [...current.options, ""] }
        : current,
    );
    setFocusOption(nextIndex);
  }

  function removeOption(index: number) {
    setDraft((current) =>
      canRemovePollOption(current)
        ? {
            ...current,
            options: current.options.filter((_, position) => position !== index),
          }
        : current,
    );
    // Field errors are keyed by option index, so drop the removed one and
    // shift every error that followed it down with its option.
    setErrors((current) => {
      const next: PollDraftErrors = {};
      let changed = false;
      for (const [key, value] of Object.entries(current)) {
        if (!key.startsWith("option-")) {
          next[key] = value;
          continue;
        }
        const position = Number(key.slice("option-".length));
        if (!Number.isFinite(position) || position === index) {
          changed = true;
          continue;
        }
        if (position < index) {
          next[key] = value;
        } else {
          next[`option-${position - 1}`] = value;
          changed = true;
        }
      }
      return changed ? next : current;
    });
    setFocusOption(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const result = validatePollDraft(draft, new Date(), {
      source,
      capabilities,
      native: kind.native,
    });
    if (!result.ok) {
      setErrors(result.errors);
      setFormError(null);
      return;
    }
    setPending(true);
    setErrors({});
    setFormError(null);
    try {
      await onCreate(result.request);
      onClose();
    } catch {
      setFormError(t("pollComposer.createFailed"));
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={pending ? () => undefined : onClose}
      title={t("pollComposer.title")}
      description={`${kindLabel} · ${kindDescription}`}
      width="md"
      footer={
        <>
          <Button
            variant="quiet"
            onClick={onClose}
            disabled={pending}
            className="max-sm:flex-1"
          >
            {t("common.cancel")}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={`${baseId}-poll-form`}
            disabled={pending}
            className="max-sm:flex-1"
          >
            {pending ? t("pollComposer.creating") : t("pollComposer.create")}
          </Button>
        </>
      }
    >
      <form id={`${baseId}-poll-form`} onSubmit={submit} className="space-y-4">
        {formError ? (
          <p role="alert" className="yord-notice yord-notice-danger">
            {formError}
          </p>
        ) : null}

        <Field
          label={t("pollComposer.question")}
          htmlFor={`${baseId}-question`}
          error={translateError(errors.question)}
          hint={t("pollComposer.questionHint")}
        >
          <input
            id={`${baseId}-question`}
            value={draft.question}
            onChange={(event) =>
              setDraft((current) => ({ ...current, question: event.target.value }))
            }
            maxLength={MAX_POLL_QUESTION}
            className={underlineInputClass}
            placeholder={t("pollComposer.questionPlaceholder")}
            aria-invalid={Boolean(errors.question)}
            aria-describedby={
              errors.question
                ? `${baseId}-question-error`
                : `${baseId}-question-hint`
            }
          />
        </Field>

        <fieldset>
          <legend className="yord-label">
            {t("pollComposer.options", {
              count: draft.options.length,
              max: MAX_POLL_OPTIONS,
            })}
          </legend>
          <div className="mt-1.5 space-y-1">
            {draft.options.map((option, index) => {
              const optionError = errors[`option-${index}`];
              return (
                <div key={index} className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="w-5 shrink-0 text-right text-meta leading-[18px] tabular-nums text-moss"
                  >
                    {index + 1}.
                  </span>
                  <div className="min-w-0 flex-1">
                    <label
                      htmlFor={`${baseId}-option-${index}`}
                      className="sr-only"
                    >
                      {t("pollComposer.option", { number: index + 1 })}
                    </label>
                    <input
                      ref={(node) => {
                        optionRefs.current[index] = node;
                      }}
                      id={`${baseId}-option-${index}`}
                      value={option}
                      onChange={(event) =>
                        updateOption(index, event.target.value)
                      }
                      maxLength={MAX_POLL_OPTION}
                      className={underlineInputClass}
                      placeholder={t("pollComposer.option", {
                        number: index + 1,
                      })}
                      aria-invalid={Boolean(optionError)}
                      aria-describedby={
                        optionError
                          ? `${baseId}-option-${index}-error`
                          : undefined
                      }
                    />
                    {optionError ? (
                      <p
                        id={`${baseId}-option-${index}-error`}
                        role="alert"
                        className="mt-1 text-micro leading-[15.4px] text-danger"
                      >
                        {translateError(optionError)}
                      </p>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    onClick={() => removeOption(index)}
                    disabled={!canRemovePollOption(draft)}
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-moss transition-colors hover:bg-paper-sunk hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:cursor-not-allowed disabled:opacity-45"
                    aria-label={t("pollComposer.removeOption", {
                      number: index + 1,
                    })}
                  >
                    <CloseIcon className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
          </div>
          {errors.options ? (
            <p role="alert" className="mt-2 text-micro leading-[15.4px] text-danger">
              {translateError(errors.options)}
            </p>
          ) : null}
          <button
            type="button"
            onClick={addOption}
            disabled={!canAddPollOption(draft)}
            className="-ml-2 mt-1 inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2 text-[15px] font-medium leading-5 text-moss transition-[background-color,color,opacity] hover:bg-paper-sunk hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:cursor-not-allowed disabled:opacity-45"
          >
            <PlusIcon className="h-4 w-4" />
            {t("pollComposer.addOption")}
          </button>
          <p className="mt-0.5 text-micro leading-[15.4px] text-moss">
            {t("pollComposer.limits", {
              min: MIN_POLL_OPTIONS,
              max: MAX_POLL_OPTIONS,
            })}
          </p>
        </fieldset>

        <hr className="yord-divider" />

        <div className="space-y-1">
          <PollToggle
            checked={draft.multiple}
            onChange={(checked) =>
              setDraft((current) => ({ ...current, multiple: checked }))
            }
            label={t("pollComposer.multiple")}
            hint={t("pollComposer.multipleHint")}
          />
          <PollToggle
            checked={draft.anonymous}
            onChange={(checked) =>
              setDraft((current) => ({ ...current, anonymous: checked }))
            }
            label={t("pollComposer.anonymous")}
            hint={t("pollComposer.anonymousHint")}
          />
        </div>

        {showExpiry ? (
          <>
            <hr className="yord-divider" />

            <Field
              label={t("pollComposer.closes")}
              htmlFor={`${baseId}-expiry`}
              optional
              error={translateError(errors.expiresAt)}
              hint={t("pollComposer.closesHint")}
            >
              <input
                id={`${baseId}-expiry`}
                type="datetime-local"
                value={draft.expiresAt}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    expiresAt: event.target.value,
                  }))
                }
                className={underlineInputClass}
                aria-invalid={Boolean(errors.expiresAt)}
                aria-describedby={
                  errors.expiresAt
                    ? `${baseId}-expiry-error`
                    : `${baseId}-expiry-hint`
                }
              />
            </Field>
          </>
        ) : null}

        <p className="yord-notice yord-notice-plain">{kindDetail}</p>
      </form>
    </Modal>
  );
}

function PollToggle({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  hint: string;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-2.5 text-ink">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-[6px] border border-edge text-transparent transition-colors peer-checked:border-signal peer-checked:bg-signal peer-checked:text-accent-ink peer-focus-visible:ring-2 peer-focus-visible:ring-signal peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-paper"
      >
        <CheckIcon className="h-3 w-3" />
      </span>
      <span className="min-w-0">
        <span className="block text-[15px] leading-[21px] text-ink">
          {label}
        </span>
        <span className="mt-0.5 block text-micro leading-[15.4px] text-moss">
          {hint}
        </span>
      </span>
    </label>
  );
}
