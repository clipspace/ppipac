"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import type { Message } from "@ppipac/contracts";

import { Button } from "@/components/ui/button";
import {
  CloseIcon,
  FileIcon,
  LockIcon,
  PaperclipIcon,
  SendIcon,
} from "@/components/ui/icons";
import { formatBytes } from "@/lib/format";
import { mediaKindForFile } from "@/lib/media";

export interface ComposerSendInput {
  text: string;
  file: File | null;
  viewOnce: boolean;
  replyTo: string | null;
  onProgress: (percent: number) => void;
}

interface ComposerProps {
  locked: boolean;
  chatTitle: string;
  replyTo: Message | null;
  editing: Message | null;
  onCancelReply: () => void;
  onCancelEdit: () => void;
  onSend: (input: ComposerSendInput) => Promise<boolean>;
  onSaveEdit: (text: string) => Promise<boolean>;
  onTyping: () => void;
}

export function Composer({
  locked,
  chatTitle,
  replyTo,
  editing,
  onCancelReply,
  onCancelEdit,
  onSend,
  onSaveEdit,
  onTyping,
}: ComposerProps) {
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [viewOnce, setViewOnce] = useState(false);
  const [pending, setPending] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) return;
    setText(editing.text ?? "");
    setFile(null);
    setViewOnce(false);
    setError(null);
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [editing]);

  useEffect(() => {
    if (!replyTo) return;
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [replyTo]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 208)}px`;
  }, [text]);

  const canSend =
    !pending &&
    !locked &&
    (editing ? text.trim().length > 0 : text.trim().length > 0 || file !== null);

  async function submit() {
    if (!canSend) return;
    const value = text.trim();
    setError(null);

    if (editing) {
      setPending(true);
      try {
        const saved = await onSaveEdit(value);
        if (saved) setText("");
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "The edit was not saved.");
      } finally {
        setPending(false);
      }
      return;
    }

    setPending(true);
    setProgress(file ? 0 : null);
    try {
      const accepted = await onSend({
        text: value,
        file,
        viewOnce: file ? viewOnce : false,
        replyTo: replyTo?.id ?? null,
        onProgress: (percent) => setProgress(percent),
      });
      if (accepted) {
        setText("");
        setFile(null);
        setViewOnce(false);
        setError(null);
        onCancelReply();
      } else {
        setError("The attachment did not upload. It is still attached; try again.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The message was not sent.");
    } finally {
      setPending(false);
      setProgress(null);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submit();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey) return;
    if (event.nativeEvent.isComposing) return;
    event.preventDefault();
    void submit();
  }

  function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0] ?? null;
    setFile(selected);
    setViewOnce(false);
    setError(null);
    event.target.value = "";
  }

  const attachKind = file ? mediaKindForFile(file) : null;
  const canViewOnce = attachKind === "image" || attachKind === "video" || attachKind === "audio";

  if (locked) {
    return (
      <div className="flex shrink-0 items-center gap-3 border-t border-rule bg-paper px-4 py-4 text-sm text-moss">
        <LockIcon className="h-4 w-4 shrink-0" />
        <p>The vault is locked. Unlock to read and send messages.</p>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="shrink-0 border-t border-rule bg-paper px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4"
    >
      {editing ? (
        <div className="mb-2 flex items-start gap-2 border-l-2 border-signal bg-paper-sunk px-3 py-2">
          <div className="min-w-0 flex-1">
            <p className="text-2xs font-semibold text-ink">Editing message</p>
            <p className="truncate text-xs text-moss">{editing.text ?? ""}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              onCancelEdit();
              setText("");
              setError(null);
            }}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-control text-moss hover:bg-paper hover:text-ink max-md:h-11 max-md:w-11"
            aria-label="Cancel editing"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {!editing && replyTo ? (
        <div className="mb-2 flex items-start gap-2 border-l-2 border-rule bg-paper-sunk px-3 py-2">
          <div className="min-w-0 flex-1">
            <p className="text-2xs font-semibold text-ink">
              Replying to {replyTo.direction === "outgoing" ? "yourself" : chatTitle}
            </p>
            <p className="truncate text-xs text-moss">
              {replyTo.text ?? "Attachment"}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancelReply}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-control text-moss hover:bg-paper hover:text-ink max-md:h-11 max-md:w-11"
            aria-label="Cancel reply"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {file ? (
        <div className="mb-2 border border-rule bg-paper-raised px-3 py-2">
          <div className="flex items-center gap-2">
            <FileIcon className="h-4 w-4 shrink-0 text-moss" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium text-ink">{file.name}</p>
              <p className="text-2xs text-moss">
                {formatBytes(file.size)} · {attachKind}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setFile(null);
                setViewOnce(false);
              }}
              className="grid h-8 w-8 place-items-center rounded-control text-moss hover:bg-paper-sunk hover:text-ink max-md:h-11 max-md:w-11"
              aria-label="Remove attachment"
            >
              <CloseIcon className="h-4 w-4" />
            </button>
          </div>
          {canViewOnce ? (
            <label className="mt-2 flex items-center gap-2 text-xs text-moss">
              <input
                type="checkbox"
                checked={viewOnce}
                onChange={(event) => setViewOnce(event.target.checked)}
                className="h-4 w-4 accent-ink"
              />
              Send as view once
            </label>
          ) : null}
        </div>
      ) : null}

      <div className="flex items-end gap-2 rounded-control focus-within:ring-2 focus-within:ring-signal focus-within:ring-offset-2 focus-within:ring-offset-paper">
        <textarea
          ref={textareaRef}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            onTyping();
          }}
          onKeyDown={handleKeyDown}
          rows={1}
          placeholder={editing ? "Edit message…" : "Write a message…"}
          aria-label={editing ? "Edit message" : "Write a message"}
          maxLength={65536}
          disabled={pending}
          className="block max-h-52 min-h-11 w-full resize-none border-0 bg-transparent px-1 py-2.5 text-md leading-6 text-ink placeholder:text-moss/80 focus-visible:outline-none disabled:opacity-60"
        />
        <Button
          type="submit"
          variant="primary"
          className="mb-0.5 shrink-0"
          disabled={!canSend}
          aria-label={editing ? "Save edit" : "Send message"}
        >
          <SendIcon className="h-4 w-4" />
          <span className="hidden sm:inline">{editing ? "Save" : "Send"}</span>
        </Button>
      </div>

      {progress !== null ? (
        <div className="mt-1.5 flex items-center gap-2" aria-live="polite">
          <div
            className="h-1 flex-1 bg-rule"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
            aria-label="Upload progress"
          >
            <div className="h-full bg-ink transition-[width]" style={{ width: `${progress}%` }} />
          </div>
          <span className="w-24 text-right text-2xs tabular-nums text-moss">
            Uploading {progress}%
          </span>
        </div>
      ) : (
        <div className="mt-1 flex items-center justify-between gap-3">
          <div className="flex items-center gap-1">
            <input
              ref={fileInputRef}
              type="file"
              className="sr-only"
              onChange={handleFile}
              accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip"
              tabIndex={-1}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-control px-2 text-xs text-moss hover:bg-paper-sunk hover:text-ink max-md:min-h-11"
            >
              <PaperclipIcon className="h-4 w-4" />
              Attach
            </button>
            <span className="hidden text-2xs text-moss sm:inline">
              Enter sends · Shift+Enter for a new line
            </span>
          </div>
          <span className="text-2xs text-moss sm:hidden">Enter sends</span>
        </div>
      )}

      {error ? (
        <p role="alert" className="mt-1.5 text-2xs leading-5 text-danger">
          {error}
        </p>
      ) : null}
    </form>
  );
}
