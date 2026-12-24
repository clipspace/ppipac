"use client";

import { useEffect, useId, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { Modal } from "@/components/ui/dialog";
import { CloseIcon, PlusIcon } from "@/components/ui/icons";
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
  validatePollDraft,
  type PollDraftErrors,
} from "@/lib/polls";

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

  useEffect(() => {
    if (!open) return;
    setDraft(newPollDraft());
    setErrors({});
    setFormError(null);
    setPending(false);
  }, [open]);

  function updateOption(index: number, value: string) {
    setDraft((current) => {
      const options = [...current.options];
      options[index] = value;
      return { ...current, options };
    });
  }

  function addOption() {
    setDraft((current) =>
      canAddPollOption(current)
        ? { ...current, options: [...current.options, ""] }
        : current,
    );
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
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const result = validatePollDraft(draft);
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
          <Button variant="quiet" onClick={onClose} disabled={pending}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={`${baseId}-poll-form`}
            disabled={pending}
          >
            {pending ? t("pollComposer.creating") : t("pollComposer.create")}
          </Button>
        </>
      }
    >
      <form id={`${baseId}-poll-form`} onSubmit={submit} className="space-y-4">
        <Field
          label={t("pollComposer.question")}
          htmlFor={`${baseId}-question`}
          error={errors.question}
          hint={t("pollComposer.questionHint")}
        >
          <input
            id={`${baseId}-question`}
            value={draft.question}
            onChange={(event) =>
              setDraft((current) => ({ ...current, question: event.target.value }))
            }
            maxLength={MAX_POLL_QUESTION}
            className={inputClass}
            placeholder={t("pollComposer.questionPlaceholder")}
            aria-invalid={Boolean(errors.question)}
          />
        </Field>

        <fieldset>
          <legend className="text-title-small text-primary">
            {t("pollComposer.options", {
              count: draft.options.length,
              max: MAX_POLL_OPTIONS,
            })}
          </legend>
          <div className="mt-2 space-y-2">
            {draft.options.map((option, index) => (
              <div key={index} className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <label htmlFor={`${baseId}-option-${index}`} className="sr-only">
                    {t("pollComposer.option", { number: index + 1 })}
                  </label>
                  <input
                    id={`${baseId}-option-${index}`}
                    value={option}
                    onChange={(event) => updateOption(index, event.target.value)}
                    maxLength={MAX_POLL_OPTION}
                    className={inputClass}
                    placeholder={t("pollComposer.option", { number: index + 1 })}
                    aria-invalid={Boolean(errors[`option-${index}`])}
                  />
                  {errors[`option-${index}`] ? (
                    <p role="alert" className="mt-1 text-label-small text-error">
                      {errors[`option-${index}`]}
                    </p>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => removeOption(index)}
                  disabled={!canRemovePollOption(draft)}
                  className="mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-full text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface disabled:opacity-38 max-md:h-12 max-md:w-12"
                  aria-label={t("pollComposer.removeOption", { number: index + 1 })}
                >
                  <CloseIcon className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
          {errors.options ? (
            <p role="alert" className="mt-2 text-label-small text-error">
              {errors.options}
            </p>
          ) : null}
          <Button
            variant="quiet"
            size="sm"
            className="mt-2 -ml-2"
            onClick={addOption}
            disabled={!canAddPollOption(draft)}
          >
            <PlusIcon className="h-4 w-4" />
            {t("pollComposer.addOption")}
          </Button>
          <p className="mt-1 text-label-small text-on-surface-variant">
            {t("pollComposer.limits", {
              min: MIN_POLL_OPTIONS,
              max: MAX_POLL_OPTIONS,
            })}
          </p>
        </fieldset>

        <div className="space-y-2 border-t border-outline-variant pt-3">
          <label className="flex items-start gap-2 text-body-medium text-on-surface">
            <input
              type="checkbox"
              checked={draft.multiple}
              onChange={(event) =>
                setDraft((current) => ({ ...current, multiple: event.target.checked }))
              }
              className="mt-1 h-4 w-4 accent-primary"
            />
            <span>
              {t("pollComposer.multiple")}
              <span className="mt-0.5 block text-label-small text-on-surface-variant">
                {t("pollComposer.multipleHint")}
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-body-medium text-on-surface">
            <input
              type="checkbox"
              checked={draft.anonymous}
              onChange={(event) =>
                setDraft((current) => ({ ...current, anonymous: event.target.checked }))
              }
              className="mt-1 h-4 w-4 accent-primary"
            />
            <span>
              {t("pollComposer.anonymous")}
              <span className="mt-0.5 block text-label-small text-on-surface-variant">
                {t("pollComposer.anonymousHint")}
              </span>
            </span>
          </label>
        </div>

        <Field
          label={t("pollComposer.closes")}
          htmlFor={`${baseId}-expiry`}
          optional
          error={errors.expiresAt}
          hint={t("pollComposer.closesHint")}
        >
          <input
            id={`${baseId}-expiry`}
            type="datetime-local"
            value={draft.expiresAt}
            onChange={(event) =>
              setDraft((current) => ({ ...current, expiresAt: event.target.value }))
            }
            className={inputClass}
            aria-invalid={Boolean(errors.expiresAt)}
          />
        </Field>

        <p className="rounded-md bg-surface-container-low px-4 py-3 text-label-small text-on-surface-variant">
          {kindDetail}
        </p>

        {formError ? (
          <p role="alert" className="text-body-small text-error">
            {formError}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
