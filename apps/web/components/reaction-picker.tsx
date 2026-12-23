"use client";

import { useEffect, useRef, useState } from "react";

import {
  customPickerEmojis,
  customQuickEmojis,
  parseCustomEmojiPalette,
} from "@/lib/custom-emoji-palette";
import { usePreferences } from "@/lib/use-preferences";
import { useToast } from "@/components/ui/toast";
import { SmileIcon } from "@/components/ui/icons";

const DEFAULT_EMOJIS = ["👍", "❤️", "😂", "🎉", "😮", "😢", "🙏"];

interface ReactionPickerProps {
  disabled?: boolean;
  onReact: (emoji: string) => Promise<void>;
}

export function ReactionPicker({ disabled = false, onReact }: ReactionPickerProps) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const { pushToast } = useToast();
  const preferences = usePreferences();
  const palette = parseCustomEmojiPalette(
    preferences["messaging.custom_emoji_palette"],
  );
  const custom = customPickerEmojis(palette);
  const quick = customQuickEmojis(palette);
  const emojis = custom.length > 0 ? custom.slice(0, 14) : DEFAULT_EMOJIS;
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function choose(emoji: string) {
    setPending(true);
    try {
      await onReact(emoji);
      setOpen(false);
    } catch (cause) {
      pushToast({
        message:
          cause instanceof Error ? cause.message : "The reaction was not sent.",
        tone: "error",
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <div ref={rootRef} className="relative inline-flex items-center gap-0.5">
      {quick.length > 0
        ? quick.slice(0, 6).map((emoji) => (
            <button
              key={`quick-${emoji}`}
              type="button"
              onClick={() => void choose(emoji)}
              disabled={disabled || pending}
              className="grid h-7 w-7 place-items-center rounded-control text-md hover:bg-paper-sunk disabled:opacity-40 max-md:h-11 max-md:w-11"
              aria-label={`React with ${emoji}`}
            >
              <span aria-hidden="true">{emoji}</span>
            </button>
          ))
        : null}
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        disabled={disabled || pending}
        className="grid h-7 w-7 place-items-center rounded-control text-moss hover:bg-paper-sunk hover:text-ink disabled:opacity-40 max-md:h-11 max-md:w-11"
        aria-label="Add a reaction"
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <SmileIcon className="h-4 w-4" />
      </button>

      {open ? (
        <div
          role="menu"
          aria-label="Choose a reaction"
          className="absolute right-0 top-full z-20 mt-1 flex max-w-[min(22rem,80vw)] flex-wrap gap-0.5 border border-edge bg-paper-raised p-1"
        >
          {emojis.map((emoji) => (
            <button
              key={emoji}
              type="button"
              role="menuitem"
              onClick={() => void choose(emoji)}
              disabled={pending}
              className="grid h-8 w-8 place-items-center text-md hover:bg-paper-sunk disabled:opacity-40"
              aria-label={`React with ${emoji}`}
            >
              <span aria-hidden="true">{emoji}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
