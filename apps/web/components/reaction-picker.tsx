"use client";

import { useEffect, useRef, useState } from "react";

import { useToast } from "@/components/ui/toast";
import { SmileIcon } from "@/components/ui/icons";
import { M3_MOTION } from "@/lib/m3";
import { usePresence } from "@/lib/use-presence";

const DEFAULT_EMOJIS = ["👍", "❤️", "😂", "🎉", "😮", "😢", "🙏"];

interface ReactionPickerProps {
  disabled?: boolean;
  onReact: (emoji: string) => Promise<void>;
}

export function ReactionPicker({ disabled = false, onReact }: ReactionPickerProps) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const { pushToast } = useToast();
  const rootRef = useRef<HTMLDivElement>(null);
  const presence = usePresence(open, M3_MOTION.duration.short2);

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
    <div ref={rootRef} className="relative inline-flex items-center">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        disabled={disabled || pending}
        className="grid h-10 w-10 place-items-center rounded-full text-on-surface-variant hover:text-on-surface disabled:opacity-38 max-md:h-12 max-md:w-12"
        aria-label="Add a reaction"
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <SmileIcon className="h-5 w-5" />
      </button>

      {presence.mounted ? (
        <div
          role="menu"
          aria-label="Choose a reaction"
          className={`m3-menu absolute right-0 top-full z-20 mt-1 flex max-w-[min(22rem,80vw)] flex-wrap gap-1 p-2 ${
            presence.leaving ? "m3-leaving" : ""
          }`}
        >
          {DEFAULT_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              role="menuitem"
              onClick={() => void choose(emoji)}
              disabled={pending}
              className="m3-state grid h-12 w-12 place-items-center rounded-xs text-body-large disabled:opacity-38"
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
