"use client";

import { useEffect, useId, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { Modal } from "@/components/ui/dialog";
import { CloseIcon, PlusIcon } from "@/components/ui/icons";
import type { Capabilities, ChatSource, PollCreateRequest } from "@/lib/beta";
import { pollKindCopy } from "@/lib/capabilities";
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
  const [draft, setDraft] = useState(newPollDraft);
  const [errors, setErrors] = useState<PollDraftErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const baseId = useId();
  const kind = pollKindCopy(capabilities, source);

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
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : "The poll was not created.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={pending ? () => undefined : onClose}
      title="Create a poll"
      description={`${kind.label} · ${kind.detail}`}
      width="md"
      footer={
        <>
          <Button variant="quiet" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={`${baseId}-poll-form`}
            disabled={pending}
          >
            {pending ? "Creating poll…" : "Create poll"}
          </Button>
        </>
      }
    >
      <form id={`${baseId}-poll-form`} onSubmit={submit} className="space-y-4">
        <Field
          label="Question"
          htmlFor={`${baseId}-question`}
          error={errors.question}
          hint="One sentence. Everyone in the conversation sees it."
        >
          <input
            id={`${baseId}-question`}
            value={draft.question}
            onChange={(event) =>
              setDraft((current) => ({ ...current, question: event.target.value }))
            }
            maxLength={MAX_POLL_QUESTION}
            className={inputClass}
            placeholder="Where should we meet?"
            aria-invalid={Boolean(errors.question)}
          />
        </Field>

        <fieldset>
          <legend className="text-xs font-semibold text-ink">
            Options ({draft.options.length}/{MAX_POLL_OPTIONS})
          </legend>
          <div className="mt-2 space-y-2">
            {draft.options.map((option, index) => (
              <div key={index} className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <label htmlFor={`${baseId}-option-${index}`} className="sr-only">
                    Option {index + 1}
                  </label>
                  <input
                    id={`${baseId}-option-${index}`}
                    value={option}
                    onChange={(event) => updateOption(index, event.target.value)}
                    maxLength={MAX_POLL_OPTION}
                    className={inputClass}
                    placeholder={`Option ${index + 1}`}
                    aria-invalid={Boolean(errors[`option-${index}`])}
                  />
                  {errors[`option-${index}`] ? (
                    <p role="alert" className="mt-1 text-2xs text-danger">
                      {errors[`option-${index}`]}
                    </p>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => removeOption(index)}
                  disabled={!canRemovePollOption(draft)}
                  className="mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-control text-moss hover:bg-paper-sunk hover:text-ink disabled:opacity-40 max-md:h-11 max-md:w-11"
                  aria-label={`Remove option ${index + 1}`}
                >
                  <CloseIcon className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
          {errors.options ? (
            <p role="alert" className="mt-2 text-2xs text-danger">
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
            Add option
          </Button>
          <p className="mt-1 text-2xs text-moss">
            At least {MIN_POLL_OPTIONS}, at most {MAX_POLL_OPTIONS}. Duplicate options
            are rejected.
          </p>
        </fieldset>

        <div className="space-y-2 border-t border-rule pt-3">
          <label className="flex items-start gap-2 text-sm text-ink">
            <input
              type="checkbox"
              checked={draft.multiple}
              onChange={(event) =>
                setDraft((current) => ({ ...current, multiple: event.target.checked }))
              }
              className="mt-1 h-4 w-4 accent-ink"
            />
            <span>
              Allow more than one choice
              <span className="mt-0.5 block text-2xs text-moss">
                Each voter can pick several options.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm text-ink">
            <input
              type="checkbox"
              checked={draft.anonymous}
              onChange={(event) =>
                setDraft((current) => ({ ...current, anonymous: event.target.checked }))
              }
              className="mt-1 h-4 w-4 accent-ink"
            />
            <span>
              Anonymous votes
              <span className="mt-0.5 block text-2xs text-moss">
                Totals are shown; voter names are not.
              </span>
            </span>
          </label>
        </div>

        <Field
          label="Closes"
          htmlFor={`${baseId}-expiry`}
          optional
          error={errors.expiresAt}
          hint="Leave blank to keep the poll open until someone closes it."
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

        <p className="border-l-2 border-rule pl-3 text-2xs leading-5 text-moss">
          {capabilities.native_polls
            ? "This source supports native polls. Votes are read from the network; ppipac cannot vote as a person."
            : "This source has no poll API. ppipac will keep the poll locally and post a readable summary to the chat."}
        </p>

        {formError ? (
          <p role="alert" className="text-xs leading-5 text-danger">
            {formError}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
