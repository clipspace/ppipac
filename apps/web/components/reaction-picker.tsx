"use client";

import { useEffect, useRef, useState } from "react";

import {
  customPickerEmojis,
  customQuickEmojis,
  parseCustomEmojiPalette,
} from "@/lib/custom-emoji-palette";
import { useI18n } from "@/lib/i18n";
import { usePreferences } from "@/lib/use-preferences";
import { GEN_Z_QUICK_EMOJI } from "@/components/settings-gen-z";
import { useToast } from "@/components/ui/toast";
import { SmileIcon } from "@/components/ui/icons";

const DEFAULT_EMOJIS = ["👍", "❤️", "😂", "🎉", "😮", "😢", "🙏"];
const RECENT_STORAGE_KEY = "ppipac.recentReactions.v1";
const MAX_RECENT = 8;

function readRecentEmojis(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is string => typeof item === "string" && item.length > 0,
      )
      .slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

function rememberRecentEmoji(emoji: string): string[] {
  const current = readRecentEmojis();
  const next = [emoji, ...current.filter((item) => item !== emoji)].slice(
    0,
    MAX_RECENT,
  );
  try {
    window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Recent reactions are a convenience; storage may be unavailable.
  }
  return next;
}

interface ReactionPickerProps {
  disabled?: boolean;
  onReact: (emoji: string) => Promise<void>;
}

export function ReactionPicker({ disabled = false, onReact }: ReactionPickerProps) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const { pushToast } = useToast();
  const { t } = useI18n();
  const preferences = usePreferences();
  const genZ = preferences["messaging.gen_z_mode"] === true;
  const palette = parseCustomEmojiPalette(
    preferences["messaging.custom_emoji_palette"],
  );
  const custom = customPickerEmojis(palette);
  const customQuick = customQuickEmojis(palette);
  // Custom quick picks win over Gen Z, matching mobile emoji-palette.ts.
  const quick =
    customQuick.length > 0
      ? customQuick
      : genZ
        ? [...GEN_Z_QUICK_EMOJI]
        : [];
  const emojis =
    custom.length > 0
      ? custom.slice(0, 14)
      : genZ
        ? Array.from(new Set([...GEN_Z_QUICK_EMOJI, ...DEFAULT_EMOJIS]))
        : DEFAULT_EMOJIS;
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const sections = [
    ...(recent.length > 0
      ? [{ id: "recent", label: "Recent", emojis: recent }]
      : []),
    ...(emojis.length > 0
      ? [
          {
            id: "palette",
            label: custom.length > 0 ? t("reaction.customPalette") : undefined,
            emojis,
          },
        ]
      : []),
  ];
  const flatItems = sections.flatMap((section) =>
    section.emojis.map((emoji) => ({ section: section.id, emoji })),
  );
  const offsets: number[] = [];
  let offset = 0;
  for (const section of sections) {
    offsets.push(offset);
    offset += section.emojis.length;
  }

  useEffect(() => {
    if (!selected) return;
    const timer = window.setTimeout(() => setSelected(null), 500);
    return () => window.clearTimeout(timer);
  }, [selected]);

  useEffect(() => {
    if (!open) return;
    setRecent(readRecentEmojis());
    const onPointer = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(0);
    const first = itemRefs.current[0];
    if (first) first.focus();
    else triggerRef.current?.focus();
  }, [open, flatItems.length]);

  async function choose(emoji: string) {
    if (pending) return;
    setSelected(emoji);
    setPending(true);
    try {
      await onReact(emoji);
      setRecent(rememberRecentEmoji(emoji));
      setOpen(false);
      triggerRef.current?.focus();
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

  function onMenuKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (event.key === "Tab") {
      setOpen(false);
      return;
    }
    if (!["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"].includes(event.key)) {
      return;
    }
    if (flatItems.length === 0) return;
    event.preventDefault();
    let next = activeIndex;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      next = (activeIndex + 1) % flatItems.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      next = (activeIndex - 1 + flatItems.length) % flatItems.length;
    } else if (event.key === "Home") {
      next = 0;
    } else {
      next = flatItems.length - 1;
    }
    setActiveIndex(next);
    itemRefs.current[next]?.focus();
  }

  return (
    <div
      ref={rootRef}
      className="relative inline-flex max-w-full flex-wrap items-center justify-end gap-0.5"
    >
      {quick.length > 0
        ? quick.slice(0, 6).map((emoji) => {
            const isSelected = selected === emoji;
            return (
              <button
                key={`quick-${emoji}`}
                type="button"
                onClick={() => void choose(emoji)}
                disabled={disabled || pending}
                className={`grid h-11 w-11 shrink-0 place-items-center rounded-full text-[18px] leading-none transition-[transform,background-color,box-shadow] duration-150 ease-[cubic-bezier(0.2,0,0.2,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:opacity-40 ${
                  isSelected
                    ? "scale-110 bg-[var(--color-accent-tint-15)] ring-2 ring-signal"
                    : "hover:bg-paper-sunk active:scale-[0.94]"
                }`}
                aria-label={`React with ${emoji}`}
              >
                <span aria-hidden="true">{emoji}</span>
              </button>
            );
          })
        : null}
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((value) => !value)}
        disabled={disabled || pending}
        className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-moss transition-[color,background-color,transform] duration-150 ease-[cubic-bezier(0.2,0,0.2,1)] hover:bg-paper-sunk hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper active:scale-[0.94] disabled:opacity-40"
        aria-label="Add a reaction"
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <SmileIcon
          className={`h-[18px] w-[18px] transition-transform duration-150 ease-[cubic-bezier(0.2,0,0.2,1)] ${
            open ? "rotate-12 scale-110 text-signal" : ""
          }`}
        />
      </button>

      {open ? (
        <div
          role="menu"
          aria-label="Choose a reaction"
          onKeyDown={onMenuKeyDown}
          className="absolute right-0 top-full z-30 mt-1.5 w-[min(15.5rem,calc(100vw-3rem))] rounded-[var(--radius-card)] border border-edge bg-paper-raised p-2 text-ink shadow-[var(--shadow-card)]"
        >
          {sections.map((section, sectionIndex) => (
            <div
              key={section.id}
              className={
                sectionIndex > 0 ? "mt-2 border-t border-rule pt-2" : undefined
              }
            >
              {section.label ? (
                <p className="mb-1 px-0.5 text-micro leading-[0.95rem] text-moss">
                  {section.label}
                </p>
              ) : null}
              <div className="grid grid-cols-5 gap-0.5">
                {section.emojis.map((emoji, emojiIndex) => {
                  const flatIndex = (offsets[sectionIndex] ?? 0) + emojiIndex;
                  const isSelected = selected === emoji;
                  return (
                    <button
                      key={`${section.id}-${emoji}`}
                      ref={(node) => {
                        itemRefs.current[flatIndex] = node;
                      }}
                      type="button"
                      role="menuitem"
                      onClick={() => void choose(emoji)}
                      onFocus={() => setActiveIndex(flatIndex)}
                      disabled={pending}
                      tabIndex={activeIndex === flatIndex ? 0 : -1}
                      className={`grid h-11 w-11 place-items-center justify-self-center rounded-[var(--radius-card)] text-[22px] leading-none transition-[transform,background-color,box-shadow] duration-150 ease-[cubic-bezier(0.2,0,0.2,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-paper-raised)] disabled:opacity-40 ${
                        isSelected
                          ? "scale-110 bg-[var(--color-accent-tint-15)] ring-2 ring-signal"
                          : "hover:bg-paper-sunk active:scale-[0.94]"
                      }`}
                      aria-label={`React with ${emoji}`}
                    >
                      <span aria-hidden="true">{emoji}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
