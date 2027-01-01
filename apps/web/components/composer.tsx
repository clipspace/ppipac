"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent as ReactClipboardEvent,
  type DragEvent as ReactDragEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import type {
  ChatParticipant,
  MediaKind,
  Message,
} from "@ppipac/contracts";

import { ScheduleMenu } from "@/components/schedule-menu";
import {
  CheckIcon,
  ClockIcon,
  CloseIcon,
  FileIcon,
  ImageIcon,
  LockIcon,
  MicIcon,
  PaperclipIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  PollIcon,
  SendIcon,
  SmileIcon,
  StickerIcon,
  ThreadIcon,
  TrashIcon,
} from "@/components/ui/icons";
import { IconButton } from "@/components/ui/icon-button";
import { PollComposer } from "@/components/poll-composer";
import type {
  Capabilities,
  ChatSource,
  PollCreateRequest,
} from "@/lib/beta";
import {
  canCreatePollInChat,
  capabilityLimitations,
  pollCreationReadOnly,
} from "@/lib/capabilities";
import {
  customPickerEmojis,
  parseCustomEmojiPalette,
} from "@/lib/custom-emoji-palette";
import {
  heldDraft,
  holdDraft,
  readDraftAttachment,
  writeDraftAttachment,
} from "@/lib/draft-attachments";
import { formatBytes } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { mediaKindForFile } from "@/lib/media";
import {
  MAX_RECORDING_MS,
  MIN_RECORDING_MS,
  WAVEFORM_BARS,
  WAVEFORM_SAMPLE_INTERVAL_MS,
  RecordingClock,
  appendWaveformBar,
  audioAnalysisSupported,
  createAnalyserBuffer,
  fallbackMeterLevel,
  formatElapsedMs,
  formatMinSeconds,
  formatRemainingMs,
  nextRecorderState,
  readAnalyserTarget,
  recentWaveformBars,
  serializeWaveformPeaks,
  smoothMeter,
  staticWaveformBars,
  supportsRecorderPause,
} from "@/lib/recorder";
import {
  containsMentionToken,
  insertMentionAtQuery,
  usableMentionName,
} from "@/lib/mentions";
import { usePreferences } from "@/lib/use-preferences";
import {
  privateReplySnippetDisplay,
  type PrivateReplyDraft,
} from "@/lib/private-reply";
import { ReplyKindIcon } from "@/components/reply-quote-bits";

export interface ComposerSendInput {
  text: string;
  file: File | null;
  viewOnce: boolean;
  replyTo: string | null;
  /** Source group message id for a native private reply send. */
  privateReplyMessageId?: string | null;
  /** Clean source quote metadata carried to optimistic/outbox rendering. */
  privateReply?: PrivateReplyDraft | null;
  kind: MediaKind | null;
  threadId: string | null;
  mentions?: string[];
  mentionAll?: boolean;
  /** Recorded voice-note metadata carried into the multipart upload. */
  voiceNote?: boolean;
  durationMs?: number;
  waveform?: number[];
  /** Only for sends that keep the composer waiting (scheduling). */
  onProgress?: (percent: number) => void;
}

interface ComposerProps {
  locked: boolean;
  chatTitle: string;
  capabilities: Capabilities;
  source: ChatSource;
  /** Server-resolved `chat.native_polls`; null/undefined on older servers. */
  nativePolls?: boolean | null;
  participants?: ChatParticipant[];
  mentionAll?: boolean;
  replyTo: Message | null;
  privateReplyDraft?: PrivateReplyDraft | null;
  editing: Message | null;
  threadId?: string | null;
  draftKey?: string;
  /** Percent of this chat's queued attachment upload, if one is running. */
  uploadProgress?: number | null;
  onCancelReply: () => void;
  onCancelPrivateReply?: () => void;
  onCancelEdit: () => void;
  onSend: (input: ComposerSendInput) => Promise<boolean>;
  /** Queue the same input for later; absent when scheduling is unavailable. */
  onSchedule?: (input: ComposerSendInput, at: Date) => Promise<boolean>;
  onSaveEdit: (text: string) => Promise<boolean>;
  onCreatePoll?: (request: PollCreateRequest) => Promise<void>;
  onTyping: () => void;
}

const DEFAULT_COMPOSER_EMOJIS = [
  "😀",
  "😂",
  "😍",
  "🥰",
  "😎",
  "🤔",
  "😮",
  "😢",
  "😡",
  "👍",
  "👎",
  "❤️",
  "🔥",
  "🎉",
  "🙏",
  "👏",
  "💯",
  "✅",
  "👀",
  "🤝",
  "😅",
  "🥳",
  "🤩",
  "😴",
] as const;

const GHOST_ICON_BUTTON =
  "grid h-11 w-11 shrink-0 place-items-center rounded-full text-moss transition-colors motion-reduce:transition-none hover:bg-paper-sunk hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:cursor-not-allowed disabled:opacity-40 active:scale-[0.97] motion-reduce:active:scale-100 disabled:active:scale-100";

/** One square action in the mobile-style attach sheet above the pill. */
function ComposerMenuTile({
  icon,
  label,
  title,
  onClick,
  disabled = false,
  expanded,
}: {
  icon: ReactNode;
  label: string;
  title?: string;
  onClick: () => void;
  disabled?: boolean;
  expanded?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={title ?? label}
      aria-expanded={expanded}
      className="group flex min-h-16 flex-col items-center justify-center gap-1.5 rounded-[var(--radius-control)] px-1 py-1.5 text-center text-micro leading-4 text-ink transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:cursor-not-allowed disabled:opacity-40 active:scale-[0.97] disabled:active:scale-100"
    >
      <span className="grid h-12 w-12 place-items-center rounded-[var(--radius-control)] border border-rule bg-paper-sunk text-moss transition-colors group-hover:border-edge group-hover:text-ink">
        {icon}
      </span>
      <span className="line-clamp-2">{label}</span>
    </button>
  );
}

/** The browser APIs a voice recorder needs; absent in some webviews. */
function recordingSupported(): boolean {
  return (
    typeof MediaRecorder !== "undefined" &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia)
  );
}

/** Opus in WebM is what every Chromium and Firefox build produces. */
function preferredAudioType(): string | null {
  if (!recordingSupported()) return null;
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/mp4",
  ];
  return (
    candidates.find((type) => MediaRecorder.isTypeSupported(type)) ?? null
  );
}

interface VoiceRecording {
  recorder: MediaRecorder;
  stream: MediaStream;
  chunks: Blob[];
  clock: RecordingClock;
  cancelled: boolean;
  stopping: boolean;
  paused: boolean;
  pauseSupported: boolean;
  analyser: AnalyserNode | null;
  analyserBuffer: Float32Array | null;
  audioContext: AudioContext | null;
  meter: number;
  /** Meter history (0..1) used for the live bars and serialized peaks. */
  waveform: number[];
  fallbackStep: number;
  cleaned: boolean;
}

interface VoiceNoteMeta {
  file: File;
  durationMs: number;
  waveform: number[];
}

function nowMs(): number {
  return typeof performance !== "undefined" &&
    typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function createStreamAnalyser(stream: MediaStream): {
  context: AudioContext;
  analyser: AnalyserNode;
} | null {
  if (!audioAnalysisSupported()) return null;
  try {
    const globals = window as unknown as {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    const Ctor = globals.AudioContext ?? globals.webkitAudioContext;
    if (!Ctor) return null;
    const context = new Ctor();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.2;
    source.connect(analyser);
    if (context.state === "suspended") {
      void context.resume().catch(() => undefined);
    }
    return { context, analyser };
  } catch {
    // The recorder still works without Web Audio; the pill falls back to a
    // deterministic breathing waveform.
    return null;
  }
}

function cleanupVoiceCapture(current: VoiceRecording): void {
  if (current.cleaned) return;
  current.cleaned = true;
  try {
    if (current.audioContext && current.audioContext.state !== "closed") {
      void current.audioContext.close().catch(() => undefined);
    }
  } catch {
    // Closing a context twice or after navigation is harmless.
  }
  try {
    current.stream.getTracks().forEach((track) => track.stop());
  } catch {
    // Tracks may already be ended by the browser.
  }
}

function draftStorageKey(key: string | undefined): string | null {
  return key ? `ppipac:draft:${key}` : null;
}

function readDraft(key: string | undefined): string {
  const storageKey = draftStorageKey(key);
  if (!storageKey) return "";
  try {
    return window.sessionStorage.getItem(storageKey) ?? "";
  } catch {
    return "";
  }
}

function writeDraft(key: string | undefined, value: string): void {
  const storageKey = draftStorageKey(key);
  if (!storageKey) return;
  try {
    if (value) window.sessionStorage.setItem(storageKey, value);
    else window.sessionStorage.removeItem(storageKey);
  } catch {
    // Storage can be unavailable in private modes. The draft is optional.
  }
}

export function Composer({
  locked,
  chatTitle,
  capabilities,
  source,
  nativePolls = null,
  participants = [],
  mentionAll = false,
  replyTo,
  privateReplyDraft = null,
  editing,
  threadId = null,
  draftKey,
  uploadProgress = null,
  onCancelReply,
  onCancelPrivateReply,
  onCancelEdit,
  onSend,
  onSchedule,
  onSaveEdit,
  onCreatePoll,
  onTyping,
}: ComposerProps) {
  const { t } = useI18n();
  const preferences = usePreferences();
  const voiceNotesAllowed = preferences["messaging.send_voice_notes"] !== false;
  const [text, setText] = useState("");
  // Another chat was open in between: bring back the file chosen here.
  const [staged] = useState(() => readDraftAttachment(draftKey));
  const [inTransit] = useState(() => heldDraft(draftKey));
  const [file, setFile] = useState<File | null>(staged?.file ?? null);
  const [kindOverride, setKindOverride] = useState<MediaKind | null>(
    staged?.kind ?? null,
  );
  const [viewOnce, setViewOnce] = useState(staged?.viewOnce ?? false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [mentionRefs, setMentionRefs] = useState<Record<string, string>>({});
  const [mentionAllSelected, setMentionAllSelected] = useState(false);
  const [mentionActive, setMentionActive] = useState(0);
  const [mentionClosed, setMentionClosed] = useState(false);
  const mentionListId = useId();
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pollOpen, setPollOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [limitsOpen, setLimitsOpen] = useState(false);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [voice, setVoice] = useState<VoiceRecording | null>(null);
  const [voiceElapsedMs, setVoiceElapsedMs] = useState(0);
  const [voicePaused, setVoicePaused] = useState(false);
  const [voiceWaveform, setVoiceWaveform] = useState<number[]>([]);
  const [voiceMinHint, setVoiceMinHint] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [voiceNoteMeta, setVoiceNoteMeta] = useState<VoiceNoteMeta | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const stickerInputRef = useRef<HTMLInputElement>(null);
  const attachButtonRef = useRef<HTMLButtonElement>(null);
  const attachMenuRef = useRef<HTMLDivElement>(null);
  const emojiButtonRef = useRef<HTMLButtonElement>(null);
  const emojiMenuRef = useRef<HTMLDivElement>(null);
  const loadedDraftRef = useRef<string | null>(null);
  const dirtyDraftRef = useRef(false);
  const voiceRef = useRef<VoiceRecording | null>(null);

  useEffect(() => {
    if (!draftKey || loadedDraftRef.current === draftKey) return;
    loadedDraftRef.current = draftKey;
    if (inTransit) return;
    const draft = readDraft(draftKey);
    if (draft) setText((current) => (current ? current : draft));
  }, [draftKey, inTransit]);

  // This chat's draft is just being scheduled; take it back if that fails.
  useEffect(() => {
    if (!inTransit) return;
    let open = true;
    void inTransit.then((draft) => {
      if (!open || !draft) return;
      setText((current) => current || draft.text);
      const returned = draft.attachment;
      if (!returned) return;
      setFile((current) => current ?? returned.file);
      setKindOverride((current) => current ?? returned.kind);
      setViewOnce((current) => current || returned.viewOnce);
    });
    return () => {
      open = false;
    };
  }, [inTransit]);

  useEffect(() => {
    if (!draftKey || editing || !dirtyDraftRef.current) return;
    writeDraft(draftKey, text);
  }, [draftKey, editing, text]);

  useEffect(() => {
    writeDraftAttachment(
      draftKey,
      file ? { file, kind: kindOverride, viewOnce } : null,
    );
  }, [draftKey, file, kindOverride, viewOnce]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(query.matches);
    update();
    if (typeof query.addEventListener === "function") {
      query.addEventListener("change", update);
      return () => query.removeEventListener("change", update);
    }
    if (typeof query.addListener === "function") {
      query.addListener(update);
      return () => query.removeListener(update);
    }
    return;
  }, []);

  useEffect(() => {
    if (!editing) return;
    setText(editing.text ?? "");
    setFile(null);
    setKindOverride(null);
    setViewOnce(false);
    setVoiceNoteMeta(null);
    setVoiceNotice(null);
    setError(null);
    setAttachMenuOpen(false);
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [editing]);

  useEffect(() => {
    if (!replyTo && !privateReplyDraft) return;
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [replyTo, privateReplyDraft]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 120)}px`;
  }, [text]);

  // Local thumbnail for a staged image; revoked as soon as the file changes.
  useEffect(() => {
    if (!file || !file.type.startsWith("image/")) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // Close the compact attach/emoji trays on Escape or an outside press.
  useEffect(() => {
    if (!attachMenuOpen && !emojiOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        attachMenuOpen &&
        target &&
        !attachMenuRef.current?.contains(target) &&
        !attachButtonRef.current?.contains(target)
      ) {
        setAttachMenuOpen(false);
      }
      if (
        emojiOpen &&
        target &&
        !emojiMenuRef.current?.contains(target) &&
        !emojiButtonRef.current?.contains(target)
      ) {
        setEmojiOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setAttachMenuOpen(false);
      setEmojiOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [attachMenuOpen, emojiOpen]);

  const canAttach = capabilities.media || capabilities.attachments;
  const canAttachMedia = capabilities.media;
  const canAttachDocuments = capabilities.attachments;
  const canPoll =
    Boolean(onCreatePoll) &&
    canCreatePollInChat(capabilities, nativePolls, source);
  const pollsReadOnly = pollCreationReadOnly(capabilities);
  const limitations = capabilityLimitations(capabilities);
  const canVoiceNotes =
    capabilities.voice && voiceNotesAllowed;
  const hasComposerMenu =
    canAttach ||
    canPoll ||
    capabilities.stickers ||
    canVoiceNotes ||
    limitations.length > 0 ||
    Boolean(onSchedule && !editing);

  const canSend =
    !pending &&
    !locked &&
    !voice &&
    capabilities.text &&
    (editing ? text.trim().length > 0 : text.trim().length > 0 || file !== null);

  const mentionMatch = editing
    ? null
    : /(^|[^\w@])@([A-Za-z0-9_.-]*)$/.exec(text);
  const mentionQuery = mentionMatch?.[2]?.toLowerCase() ?? null;
  const mentionSuggestions = useMemo(() => {
    if (mentionQuery === null) return [];
    return participants
      .filter((participant) => {
        const label = usableMentionName(participant);
        if (!label) return false;
        const name = label.toLowerCase();
        const id = participant.id.toLowerCase();
        return (
          mentionQuery === "" ||
          name.includes(mentionQuery) ||
          id.includes(mentionQuery)
        );
      })
      .slice(0, 6);
  }, [mentionQuery, participants]);
  const showMentionAll =
    mentionQuery !== null &&
    mentionAll &&
    (mentionQuery === "" || "all".startsWith(mentionQuery));
  const showMentions =
    mentionQuery !== null &&
    !mentionClosed &&
    (mentionSuggestions.length > 0 || showMentionAll);
  const mentionOptionCount =
    mentionSuggestions.length + (showMentionAll ? 1 : 0);
  const activeMentionIndex =
    mentionOptionCount > 0 ? Math.min(mentionActive, mentionOptionCount - 1) : 0;
  const mentionOptionId = (index: number) =>
    `${mentionListId}-option-${index}`;

  useEffect(() => {
    setMentionActive(0);
    setMentionClosed(false);
  }, [mentionQuery]);

  const composerEmojis = useMemo(() => {
    const palette = parseCustomEmojiPalette(
      preferences["messaging.custom_emoji_palette"],
    );
    const custom = customPickerEmojis(palette);
    const source = custom.length > 0 ? custom : [...DEFAULT_COMPOSER_EMOJIS];
    return Array.from(new Set(source)).slice(0, 48);
  }, [preferences]);

  function chooseMention(participant: ChatParticipant) {
    const label = usableMentionName(participant);
    if (!label) return;
    const nextText = insertMentionAtQuery(text, label);
    if (nextText === null) return;
    setText(nextText);
    setMentionClosed(false);
    setMentionActive(0);
    setMentionRefs((current) => ({
      ...current,
      [participant.id]: label,
    }));
    requestAnimationFrame(() => textareaRef.current?.focus());
  }

  function chooseMentionAll() {
    const nextText = insertMentionAtQuery(text, "all");
    if (nextText === null) return;
    setText(nextText);
    setMentionAllSelected(true);
    setMentionClosed(false);
    setMentionActive(0);
    requestAnimationFrame(() => textareaRef.current?.focus());
  }

  function chooseMentionAt(index: number) {
    const participant = mentionSuggestions[index];
    if (participant) {
      chooseMention(participant);
      return;
    }
    if (showMentionAll && index === mentionSuggestions.length) {
      chooseMentionAll();
    }
  }

  function privateReplyHeading(): string {
    if (!privateReplyDraft) return "";
    const sender =
      privateReplyDraft.senderName?.trim() || t("privateReply.unknownSender");
    const group = privateReplyDraft.chatTitle?.trim() || "";
    return group ? t("privateReply.senderGroup", { sender, group }) : sender;
  }

  function privateReplySnippet(): string {
    if (!privateReplyDraft) return "";
    const display = privateReplySnippetDisplay({
      deleted: privateReplyDraft.deleted,
      viewOnce: privateReplyDraft.viewOnce,
      text: privateReplyDraft.text,
      kind: privateReplyDraft.kind,
      mediaKind: privateReplyDraft.mediaKind,
    });
    return "key" in display
      ? t(display.key, display.params)
      : display.text;
  }

  function activeMentions(): string[] {
    return Object.entries(mentionRefs)
      .filter(([, name]) => containsMentionToken(text, name))
      .map(([id]) => id);
  }

  function insertEmoji(emoji: string) {
    const textarea = textareaRef.current;
    const start = textarea?.selectionStart ?? text.length;
    const end = textarea?.selectionEnd ?? text.length;
    const next = `${text.slice(0, start)}${emoji}${text.slice(end)}`;
    setText(next);
    dirtyDraftRef.current = true;
    if (!editing) onTyping();
    setEmojiOpen(false);
    requestAnimationFrame(() => {
      const node = textareaRef.current;
      if (!node) return;
      node.focus();
      const caret = start + emoji.length;
      try {
        node.setSelectionRange(caret, caret);
      } catch {
        // Selection is unavailable while the field is not focusable.
      }
    });
  }

  function stageFile(selected: File | null | undefined, kind: MediaKind | null = null) {
    if (!selected) return;
    setFile(selected);
    setKindOverride(kind);
    setViewOnce(false);
    setVoiceNoteMeta(null);
    setVoiceNotice(null);
    setError(null);
  }

  async function submit() {
    if (!canSend || pendingRef.current) return;
    pendingRef.current = true;
    const value = text.trim();
    setError(null);

    if (editing) {
      setPending(true);
      try {
        const saved = await onSaveEdit(value);
        if (saved) {
          setText("");
          dirtyDraftRef.current = false;
          writeDraft(draftKey, "");
        }
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : t("composer.editNotSaved"));
      } finally {
        pendingRef.current = false;
        setPending(false);
      }
      return;
    }

    // The message is queued at once and its file uploads in the background, so
    // the composer stays usable for the next one.
    const mentions = activeMentions();
    const mentionAllValue =
      mentionAllSelected && /(^|\s)@all(?=\s|$)/i.test(value);
    const voiceMeta =
      file && voiceNoteMeta?.file === file ? voiceNoteMeta : null;
    try {
      const accepted = await onSend({
        text: value,
        file,
        viewOnce: file ? viewOnce : false,
        replyTo: privateReplyDraft ? null : replyTo?.id ?? null,
        privateReplyMessageId: privateReplyDraft?.messageId ?? null,
        ...(privateReplyDraft ? { privateReply: privateReplyDraft } : {}),
        kind: kindOverride,
        threadId,
        ...(voiceMeta
          ? {
              voiceNote: true,
              durationMs: voiceMeta.durationMs,
              ...(voiceMeta.waveform.length > 0
                ? { waveform: voiceMeta.waveform }
                : {}),
            }
          : {}),
        ...(mentions.length > 0 ? { mentions } : {}),
        ...(mentionAllValue ? { mentionAll: true } : {}),
      });
      if (accepted) {
        // Keep anything typed while the message was being queued.
        setText((current) => (current === text ? "" : current));
        setFile((current) => (current === file ? null : current));
        if (file && voiceNoteMeta?.file === file) setVoiceNoteMeta(null);
        // Said here too: another chat may be open, so no effect would run.
        writeDraftAttachment(draftKey, null);
        setKindOverride(null);
        setViewOnce(false);
        setVoiceNotice(null);
        setMentionRefs({});
        setMentionAllSelected(false);
        setError(null);
        dirtyDraftRef.current = false;
        writeDraft(draftKey, "");
        onCancelReply();
      } else {
        setError(
          file ? t("composer.attachFailed") : t("composer.messageNotSent"),
        );
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("composer.messageNotSent"));
    } finally {
      pendingRef.current = false;
    }
  }

  async function submitScheduled(at: Date) {
    if (!onSchedule || !canSend || pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setProgress(file ? 0 : null);
    setError(null);
    const mentions = activeMentions();
    const mentionAllValue =
      mentionAllSelected && /(^|\s)@all(?=\s|$)/i.test(text.trim());
    const attachment = file ? { file, kind: kindOverride, viewOnce } : null;
    const voiceMeta =
      file && voiceNoteMeta?.file === file ? voiceNoteMeta : null;
    try {
      const scheduling = onSchedule(
        {
          text: text.trim(),
          file,
          viewOnce: file ? viewOnce : false,
          replyTo: privateReplyDraft ? null : replyTo?.id ?? null,
          privateReplyMessageId: privateReplyDraft?.messageId ?? null,
          ...(privateReplyDraft ? { privateReply: privateReplyDraft } : {}),
          kind: kindOverride,
          threadId,
          ...(voiceMeta
            ? {
                voiceNote: true,
                durationMs: voiceMeta.durationMs,
                ...(voiceMeta.waveform.length > 0
                  ? { waveform: voiceMeta.waveform }
                  : {}),
              }
            : {}),
          ...(mentions.length > 0 ? { mentions } : {}),
          ...(mentionAllValue ? { mentionAll: true } : {}),
          onProgress: (percent) => setProgress(percent),
        },
        at,
      );
      holdDraft(draftKey, { text, attachment }, scheduling);
      const accepted = await scheduling;
      if (accepted) {
        setText("");
        setFile(null);
        if (file && voiceNoteMeta?.file === file) setVoiceNoteMeta(null);
        setKindOverride(null);
        setViewOnce(false);
        setVoiceNotice(null);
        setMentionRefs({});
        setMentionAllSelected(false);
        dirtyDraftRef.current = false;
        // Another composer for this chat may hold newer text by now.
        if (readDraft(draftKey) === text) writeDraft(draftKey, "");
        onCancelReply();
      } else {
        setError(t("composer.messageNotScheduled"));
      }
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("composer.messageNotScheduled"),
      );
    } finally {
      pendingRef.current = false;
      setPending(false);
      setProgress(null);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submit();
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;
    if (showMentions && mentionOptionCount > 0) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setMentionActive((index) => {
          const current = Math.min(index, mentionOptionCount - 1);
          return (current + 1) % mentionOptionCount;
        });
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setMentionActive((index) => {
          const current = Math.min(index, mentionOptionCount - 1);
          return (current - 1 + mentionOptionCount) % mentionOptionCount;
        });
        return;
      }
      if (event.key === "Enter" || (event.key === "Tab" && !event.shiftKey)) {
        event.preventDefault();
        chooseMentionAt(activeMentionIndex);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setMentionClosed(true);
        return;
      }
    }
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    void submit();
  }

  function handleFile(
    event: ChangeEvent<HTMLInputElement>,
    kind: MediaKind | null = null,
  ) {
    const selected = event.target.files?.[0];
    // Closing the picker keeps what was chosen before.
    if (!selected) return;
    stageFile(selected, kind);
    event.target.value = "";
  }

  function handleDragOver(event: ReactDragEvent<HTMLFormElement>) {
    if (!canAttach || editing) return;
    const types = Array.from(event.dataTransfer.types ?? []);
    if (!types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDragActive(true);
  }

  function handleDragLeave(event: ReactDragEvent<HTMLFormElement>) {
    const next = event.relatedTarget as Node | null;
    if (next && event.currentTarget.contains(next)) return;
    setDragActive(false);
  }

  function handleDrop(event: ReactDragEvent<HTMLFormElement>) {
    if (!canAttach || editing) return;
    event.preventDefault();
    setDragActive(false);
    const dropped = event.dataTransfer.files?.[0] ?? null;
    if (!dropped) return;
    stageFile(dropped);
  }

  function handlePaste(event: ReactClipboardEvent<HTMLTextAreaElement>) {
    if (editing || !canAttach) return;
    let pasted: File | null = event.clipboardData?.files?.[0] ?? null;
    if (!pasted) {
      const items = event.clipboardData?.items;
      if (items) {
        for (const item of Array.from(items)) {
          if (item.kind !== "file") continue;
          pasted = item.getAsFile();
          if (pasted) break;
        }
      }
    }
    if (!pasted) return;
    event.preventDefault();
    stageFile(pasted);
  }

  /* ----------------------------------------------------------- voice notes */

  useEffect(() => {
    if (!voice) return;
    setVoiceElapsedMs(voice.clock.elapsed(nowMs()));
    const timer = window.setInterval(() => {
      const current = voiceRef.current;
      if (!current || current.stopping || current.cancelled) return;
      const now = nowMs();
      const elapsed = current.clock.elapsed(now);
      setVoiceElapsedMs(elapsed);
      if (elapsed >= MIN_RECORDING_MS) setVoiceMinHint(false);
      if (current.clock.reachedMax(now)) {
        if (current.recorder.state === "inactive") return;
        current.stopping = true;
        current.clock.pause(now);
        setVoiceElapsedMs(current.clock.elapsed(now));
        setVoiceNotice(t("composer.recordingMaxReached"));
        try {
          current.recorder.stop();
        } catch {
          cleanupVoiceCapture(current);
          voiceRef.current = null;
          setVoice(null);
          setVoicePaused(false);
          setVoiceElapsedMs(0);
          setVoiceWaveform([]);
          setError(t("composer.recordingFailed"));
        }
        return;
      }
      if (current.clock.paused) return;
      let target: number;
      if (current.analyser && current.analyserBuffer) {
        target = readAnalyserTarget(current.analyser, current.analyserBuffer);
      } else {
        current.fallbackStep += 1;
        target = fallbackMeterLevel(current.fallbackStep);
      }
      current.meter = smoothMeter(current.meter, target);
      if (current.analyser || !reducedMotion) {
        current.waveform = appendWaveformBar(
          current.waveform,
          current.meter,
        );
      }
      if (!reducedMotion) {
        setVoiceWaveform(
          recentWaveformBars(current.waveform, WAVEFORM_BARS),
        );
      }
    }, WAVEFORM_SAMPLE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [voice, reducedMotion, t]);

  // Leaving the chat (or the page) must not leave the microphone open.
  useEffect(() => {
    return () => {
      const current = voiceRef.current;
      if (!current) return;
      current.cancelled = true;
      current.stopping = true;
      try {
        if (current.recorder.state !== "inactive") current.recorder.stop();
      } catch {
        // The recorder may already be gone during navigation.
      }
      cleanupVoiceCapture(current);
      voiceRef.current = null;
    };
  }, []);

  async function startVoiceRecording() {
    if (voiceRef.current) return;
    setError(null);
    setVoiceMinHint(false);
    setVoiceNotice(null);
    setVoiceWaveform([]);
    setVoiceElapsedMs(0);
    setVoicePaused(false);
    if (!recordingSupported()) {
      setError(t("composer.recordingUnsupported"));
      return;
    }
    let stream: MediaStream | null = null;
    let audioContext: AudioContext | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = preferredAudioType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      const analysis = createStreamAnalyser(stream);
      audioContext = analysis?.context ?? null;
      const analyser = analysis?.analyser ?? null;
      const current: VoiceRecording = {
        recorder,
        stream,
        chunks: [],
        clock: new RecordingClock(nowMs()),
        cancelled: false,
        stopping: false,
        paused: false,
        pauseSupported: supportsRecorderPause(recorder),
        analyser,
        analyserBuffer: analyser ? createAnalyserBuffer(analyser.fftSize) : null,
        audioContext,
        meter: 0,
        waveform: [],
        fallbackStep: 0,
        cleaned: false,
      };

      recorder.addEventListener("dataavailable", (event) => {
        if (event.data.size > 0) current.chunks.push(event.data);
      });
      recorder.addEventListener("stop", () => {
        cleanupVoiceCapture(current);
        voiceRef.current = null;
        setVoice(null);
        setVoicePaused(false);
        setVoiceMinHint(false);
        setVoiceWaveform([]);
        setVoiceElapsedMs(0);
        if (current.cancelled) return;
        const type = recorder.mimeType || mimeType || "audio/webm";
        const extension = type.includes("ogg")
          ? "ogg"
          : type.includes("mp4")
            ? "m4a"
            : "webm";
        const blob = new Blob(current.chunks, { type });
        if (blob.size === 0) {
          setError(t("composer.recordingEmpty"));
          return;
        }
        const durationMs = Math.max(
          0,
          Math.round(current.clock.elapsed(nowMs())),
        );
        const waveform = current.analyser
          ? serializeWaveformPeaks(current.waveform, WAVEFORM_BARS)
          : [];
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        const note = new File(
          [blob],
          `voice-note-${stamp}.${extension}`,
          { type },
        );
        setFile(note);
        setKindOverride("audio");
        setViewOnce(false);
        setVoiceNoteMeta({ file: note, durationMs, waveform });
      });

      recorder.start(250);
      voiceRef.current = current;
      setVoice(current);
    } catch (cause) {
      stream?.getTracks().forEach((track) => track.stop());
      if (audioContext && audioContext.state !== "closed") {
        void audioContext.close().catch(() => undefined);
      }
      const denied =
        cause instanceof DOMException &&
        (cause.name === "NotAllowedError" || cause.name === "SecurityError");
      setError(
        denied ? t("composer.micDenied") : t("composer.recordingFailed"),
      );
    }
  }

  function stopVoiceRecording() {
    const current = voiceRef.current;
    if (!current || current.stopping) return;
    const now = nowMs();
    if (!current.clock.canStop(now, MIN_RECORDING_MS)) {
      setVoiceMinHint(true);
      return;
    }
    current.clock.pause(now);
    setVoiceElapsedMs(current.clock.elapsed(now));
    current.stopping = true;
    try {
      if (current.recorder.state !== "inactive") current.recorder.stop();
    } catch {
      cleanupVoiceCapture(current);
      voiceRef.current = null;
      setVoice(null);
      setVoicePaused(false);
      setVoiceElapsedMs(0);
      setVoiceWaveform([]);
      setError(t("composer.recordingFailed"));
    }
  }

  function toggleVoicePause() {
    const current = voiceRef.current;
    if (
      !current ||
      current.stopping ||
      current.cancelled ||
      !current.pauseSupported ||
      current.recorder.state === "inactive"
    ) {
      return;
    }
    const now = nowMs();
    if (!current.paused) {
      const next = nextRecorderState("recording", "pause", {
        pauseSupported: current.pauseSupported,
      });
      if (next !== "paused") return;
      try {
        current.recorder.pause();
      } catch {
        setError(t("composer.recordingFailed"));
        return;
      }
      current.paused = true;
      current.clock.pause(now);
      setVoiceElapsedMs(current.clock.elapsed(now));
      setVoicePaused(true);
      return;
    }
    const next = nextRecorderState("paused", "resume", {
      pauseSupported: current.pauseSupported,
    });
    if (next !== "recording") return;
    try {
      current.recorder.resume();
    } catch {
      setError(t("composer.recordingFailed"));
      return;
    }
    current.paused = false;
    current.clock.resume(now);
    setVoicePaused(false);
  }

  function cancelVoiceRecording() {
    const current = voiceRef.current;
    if (!current) return;
    current.cancelled = true;
    current.stopping = true;
    try {
      if (current.recorder.state !== "inactive") current.recorder.stop();
    } catch {
      // Cleanup below still releases the microphone.
    }
    cleanupVoiceCapture(current);
    voiceRef.current = null;
    setVoice(null);
    setVoicePaused(false);
    setVoiceElapsedMs(0);
    setVoiceWaveform([]);
    setVoiceMinHint(false);
    setVoiceNotice(null);
  }

  const shownProgress = progress ?? uploadProgress;
  const attachKind = file ? kindOverride ?? mediaKindForFile(file) : null;
  const canViewOnce =
    source === "whatsapp" &&
    (attachKind === "image" ||
      attachKind === "video" ||
      attachKind === "audio");
  const mediaAccept = canAttachMedia ? "image/*,video/*,audio/*" : "";
  const documentsAccept = canAttachDocuments
    ? ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip"
    : "";
  const accept = [mediaAccept, documentsAccept].filter(Boolean).join(",");

  if (locked) {
    return (
      <div className="flex shrink-0 items-center gap-3 bg-paper px-4 py-4 text-sm text-moss">
        <LockIcon className="h-4 w-4 shrink-0" />
        <p>The vault is locked. Unlock to read and send messages.</p>
      </div>
    );
  }

  if (!capabilities.text) {
    return (
      <div className="flex shrink-0 items-center gap-3 bg-paper px-4 py-4 text-sm text-moss">
        <p>This source does not advertise text messages. Sending is unavailable.</p>
      </div>
    );
  }

  const hasSendableText = text.trim().length > 0;
  const hasContent = hasSendableText || file !== null;
  const showActionMic = !editing && !hasContent && canVoiceNotes;
  const kindLabel =
    kindOverride === "audio"
      ? "Voice note"
      : kindOverride === "sticker"
        ? "Sticker"
        : attachKind;
  const voiceRemainingMs = Math.max(0, MAX_RECORDING_MS - voiceElapsedMs);
  const activeVoiceBars = reducedMotion
    ? staticWaveformBars(WAVEFORM_BARS)
    : voiceWaveform;

  return (
    <>
      <form
        onSubmit={handleSubmit}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className="relative z-20 max-md:sticky max-md:bottom-0 shrink-0 bg-paper pt-1 max-md:pt-0"
      >
        {threadId ? (
          <div className="mx-auto mb-1 w-full max-w-3xl px-2">
            <div className="flex items-center gap-2 border-l-2 border-rule pl-2 pr-1 py-1">
              <ThreadIcon className="h-4 w-4 shrink-0 text-moss" />
              <p className="min-w-0 flex-1 text-meta leading-5 text-ink">
                <span className="font-medium">Replying in thread</span>
                <span className="text-moss"> The message stays with this thread.</span>
              </p>
            </div>
          </div>
        ) : null}

        {editing ? (
          <div className="mx-auto mb-1 w-full max-w-3xl px-2">
            <div className="flex items-start gap-2 border-l-2 border-signal pl-2 pr-0.5 py-0.5">
              <div className="min-w-0 flex-1 py-1">
                <p className="text-meta font-medium leading-5 text-ink">Editing message</p>
                <p className="truncate text-meta leading-5 text-moss">{editing.text ?? ""}</p>
              </div>
              <IconButton
                label={t("composer.cancelEdit")}
                icon={<CloseIcon className="h-4 w-4" />}
                onClick={() => {
                  onCancelEdit();
                  setText("");
                  setError(null);
                }}
                className="rounded-full"
              />
            </div>
          </div>
        ) : null}

        {!editing && privateReplyDraft ? (
          <div className="mx-auto mb-1 w-full max-w-3xl px-2">
            <div
              role="group"
              aria-label={t("privateReply.label")}
              className="flex items-start gap-2 border-s-2 border-signal ps-2 pe-0.5 py-0.5"
            >
              <div className="min-w-0 flex-1 py-1">
                <p
                  className="flex min-w-0 items-center gap-1.5 text-meta font-medium leading-5 text-ink"
                  dir="auto"
                >
                  <LockIcon
                    className="h-3.5 w-3.5 shrink-0 text-signal"
                    aria-hidden="true"
                  />
                  <span className="truncate">{privateReplyHeading()}</span>
                </p>
                <p className="flex min-w-0 items-center gap-1.5 text-meta leading-5 text-moss">
                  <ReplyKindIcon
                    kind={privateReplyDraft.kind}
                    mediaKind={privateReplyDraft.mediaKind}
                    viewOnce={privateReplyDraft.viewOnce}
                    className="h-3.5 w-3.5 shrink-0"
                  />
                  <span className="truncate" dir="auto">
                    {privateReplySnippet()}
                  </span>
                </p>
              </div>
              <IconButton
                label={t("composer.cancelReply")}
                icon={<CloseIcon className="h-4 w-4" />}
                onClick={onCancelPrivateReply ?? onCancelReply}
                className="rounded-full"
              />
            </div>
          </div>
        ) : !editing && replyTo && capabilities.replies ? (
          <div className="mx-auto mb-1 w-full max-w-3xl px-2">
            <div className="flex items-start gap-2 border-s-2 border-signal ps-2 pe-0.5 py-0.5">
              <div className="min-w-0 flex-1 py-1">
                <p className="text-meta font-medium leading-5 text-ink">
                  {t("composer.replyTo", {
                    target:
                      replyTo.direction === "outgoing"
                        ? t("chat.you")
                        : chatTitle,
                  })}
                </p>
                <p className="truncate text-meta leading-5 text-moss">
                  {replyTo.text ?? t("common.attachment")}
                </p>
              </div>
              <IconButton
                label={t("composer.cancelReply")}
                icon={<CloseIcon className="h-4 w-4" />}
                onClick={onCancelReply}
                className="rounded-full"
              />
            </div>
          </div>
        ) : null}

        {file ? (
          <div className="mx-auto mb-1 w-full max-w-3xl px-2">
            <div className="rounded-[var(--radius-control)] border border-rule bg-paper-raised p-1.5">
              <div className="flex items-center gap-2.5">
                {previewUrl ? (
                  // The blob URL is local to this staged file.
                  <img
                    src={previewUrl}
                    alt=""
                    className="h-[60px] w-[60px] shrink-0 rounded-[var(--radius-control)] border border-rule object-cover"
                  />
                ) : (
                  <span className="grid h-[60px] w-[60px] shrink-0 place-items-center rounded-[var(--radius-control)] bg-paper-sunk text-moss">
                    {kindOverride === "audio" ? (
                      <MicIcon className="h-5 w-5" />
                    ) : (
                      <FileIcon className="h-5 w-5" />
                    )}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-ui font-medium text-ink">{file.name}</p>
                  <p className="text-micro text-moss">
                    {formatBytes(file.size)} · {kindLabel}
                    {voiceNoteMeta && voiceNoteMeta.file === file
                      ? ` · ${formatElapsedMs(voiceNoteMeta.durationMs)}`
                      : ""}
                  </p>
                </div>
                <IconButton
                  label={t("composer.removeAttachment")}
                  icon={<CloseIcon className="h-4 w-4" />}
                  onClick={() => {
                    setFile(null);
                    setKindOverride(null);
                    setViewOnce(false);
                    setVoiceNoteMeta(null);
                    setVoiceNotice(null);
                  }}
                  className="rounded-full"
                />
              </div>
              {canViewOnce ? (
                <label className="mt-1 flex min-h-11 cursor-pointer items-center gap-2 px-1.5 text-meta text-moss">
                  <input
                    type="checkbox"
                    checked={viewOnce}
                    onChange={(event) => setViewOnce(event.target.checked)}
                    className="h-5 w-5 accent-[var(--color-signal)]"
                  />
                  Send as view once
                </label>
              ) : null}
            </div>
          </div>
        ) : null}

        {source === "local" ? (
          <p className="mx-auto w-full max-w-3xl px-4 pt-1 text-micro leading-4 text-moss">
            <span className="font-medium text-ink">Stays on this server.</span>{" "}
            {capabilities.media
              ? "Photos are copied to the other account's vault."
              : "Text only: attachments are not copied to other accounts."}
          </p>
        ) : null}

        {dragActive ? (
          <p className="mx-auto w-full max-w-3xl px-4 pt-1 text-micro text-signal">
            Drop to attach a file
          </p>
        ) : null}

        {showMentions ? (
          <div className="mx-auto w-full max-w-3xl px-2 pb-1">
            <div
              id={mentionListId}
              role="listbox"
              aria-label={t("composer.mentions")}
              className="max-h-52 overflow-y-auto rounded-[var(--radius-control)] border border-edge border-control-edge! bg-paper-raised py-1 shadow-[var(--shadow-card)]"
            >
              {mentionSuggestions.map((participant, index) => (
                <button
                  key={participant.id}
                  id={mentionOptionId(index)}
                  type="button"
                  role="option"
                  aria-selected={activeMentionIndex === index}
                  tabIndex={-1}
                  onMouseEnter={() => setMentionActive(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => chooseMention(participant)}
                  className={`flex min-h-11 w-full items-center justify-between gap-2 px-3 text-left text-ui text-ink transition-colors hover:bg-paper-sunk focus-visible:outline-none focus-visible:bg-paper-sunk ${
                    activeMentionIndex === index ? "bg-paper-sunk" : ""
                  }`}
                >
                  <span className="truncate">
                    {usableMentionName(participant) ?? participant.id}
                  </span>
                  {participant.phone_number ? (
                    <span className="shrink-0 text-micro text-moss">
                      {participant.phone_number}
                    </span>
                  ) : null}
                </button>
              ))}
              {showMentionAll ? (
                <button
                  id={mentionOptionId(mentionSuggestions.length)}
                  type="button"
                  role="option"
                  aria-selected={
                    activeMentionIndex === mentionSuggestions.length
                  }
                  tabIndex={-1}
                  onMouseEnter={() =>
                    setMentionActive(mentionSuggestions.length)
                  }
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={chooseMentionAll}
                  className={`flex min-h-11 w-full items-center gap-2 px-3 text-left text-ui font-medium text-ink transition-colors hover:bg-paper-sunk focus-visible:outline-none focus-visible:bg-paper-sunk ${
                    activeMentionIndex === mentionSuggestions.length
                      ? "bg-paper-sunk"
                      : ""
                  }`}
                >
                  @all
                  <span className="text-micro font-normal text-moss">
                    {t("composer.mentionAll")}
                  </span>
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {shownProgress !== null ? (
          <div className="mx-auto w-full max-w-3xl px-4 pt-1 pb-1" aria-live="polite">
            <div className="flex items-center gap-2">
              <div
                className="h-1 flex-1 overflow-hidden rounded-full bg-rule"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={shownProgress}
                aria-label="Upload progress"
              >
                <div
                  className="h-full rounded-full bg-signal transition-[width]"
                  style={{ width: `${shownProgress}%` }}
                />
              </div>
              <span className="shrink-0 text-micro tabular-nums text-moss">
                Uploading {shownProgress}%
              </span>
            </div>
          </div>
        ) : null}

        <div className="mx-auto flex w-full max-w-3xl items-end gap-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] pt-1 max-md:pt-1.5">
          {voice ? (
            <div
              role="group"
              aria-label={
                voicePaused
                  ? t("composer.recordingPaused")
                  : t("composer.recording")
              }
              className={`flex min-h-14 w-full min-w-0 items-center gap-1.5 rounded-[var(--radius-composer)] border bg-paper-raised px-1.5 py-1.5 transition-colors motion-reduce:transition-none sm:gap-2.5 sm:px-2 ${
                voicePaused ? "border-rule" : "border-danger/40"
              }`}
            >
              <button
                type="button"
                onClick={cancelVoiceRecording}
                aria-label={t("composer.cancelRecording")}
                title={t("composer.discardRecording")}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-danger transition-colors motion-reduce:transition-none hover:bg-paper-sunk focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper active:scale-[0.97] motion-reduce:active:scale-100"
              >
                <TrashIcon className="h-5 w-5" />
              </button>

              <div className="min-w-0 flex-1">
                <div
                  className={`relative flex h-7 items-center gap-[2px] transition-opacity motion-reduce:transition-none ${
                    voicePaused ? "opacity-45" : ""
                  }`}
                  aria-hidden="true"
                >
                  {Array.from({ length: WAVEFORM_BARS }, (_, index) => {
                    const hasBar = index < activeVoiceBars.length;
                    const level = hasBar ? activeVoiceBars[index]! : 0.12;
                    return (
                      <span
                        key={index}
                        className={`min-w-0 flex-1 rounded-full transition-[height] duration-75 motion-reduce:transition-none ${
                          hasBar
                            ? "bg-signal"
                            : voicePaused
                              ? "bg-rule"
                              : "bg-rule motion-safe:animate-pulse"
                        }`}
                        style={{
                          height: `${Math.max(14, Math.round(level * 100))}%`,
                          ...(hasBar
                            ? {}
                            : { animationDelay: `${index * 35}ms` }),
                        }}
                      />
                    );
                  })}
                  {voicePaused ? (
                    <span className="pointer-events-none absolute inset-0 flex items-center justify-center gap-1 rounded-[var(--radius-control)] bg-paper-raised/75 px-1 text-[10px] font-medium leading-3 text-moss">
                      <PauseIcon className="h-3 w-3 shrink-0" />
                      <span className="truncate">
                        {t("composer.recordingPaused")}
                      </span>
                    </span>
                  ) : null}
                </div>
                <div
                  className="mt-0.5 flex min-w-0 items-center justify-between gap-1.5 text-[10px] leading-4 tabular-nums sm:text-[11px]"
                  aria-hidden="true"
                >
                  <span className="shrink-0 font-medium text-ink">
                    {formatElapsedMs(voiceElapsedMs)}
                  </span>
                  <span
                    className={`min-w-0 truncate ${
                      voiceRemainingMs <= 5_000 ? "text-danger" : "text-moss"
                    }`}
                  >
                    {t("composer.recordingRemaining", {
                      time: formatRemainingMs(voiceRemainingMs),
                    })}
                  </span>
                </div>
                <span
                  className="sr-only"
                  role="timer"
                  aria-live="polite"
                  aria-atomic="true"
                >
                  {voicePaused ? `${t("composer.recordingPaused")}. ` : ""}
                  {formatElapsedMs(voiceElapsedMs)} /{" "}
                  {t("composer.recordingRemaining", {
                    time: formatRemainingMs(voiceRemainingMs),
                  })}
                </span>
              </div>

              {voice.pauseSupported ? (
                <button
                  type="button"
                  onClick={toggleVoicePause}
                  aria-label={
                    voicePaused
                      ? t("composer.resumeRecording")
                      : t("composer.pauseRecording")
                  }
                  title={
                    voicePaused
                      ? t("composer.resumeRecording")
                      : t("composer.pauseRecording")
                  }
                  aria-pressed={voicePaused}
                  className={`grid h-11 w-11 shrink-0 place-items-center rounded-full border transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper active:scale-[0.97] motion-reduce:active:scale-100 ${
                    voicePaused
                      ? "border-signal bg-signal text-accent-ink hover:bg-accent-hover"
                      : "border-rule bg-paper-sunk text-ink hover:border-edge hover:bg-paper-raised"
                  }`}
                >
                  {voicePaused ? (
                    <PlayIcon className="h-5 w-5 translate-x-[1px]" />
                  ) : (
                    <PauseIcon className="h-5 w-5" />
                  )}
                </button>
              ) : null}

              <button
                type="button"
                onClick={stopVoiceRecording}
                aria-label={t("composer.stopRecording")}
                title={
                  voiceElapsedMs < MIN_RECORDING_MS
                    ? t("composer.recordingMinHint", {
                        seconds: formatMinSeconds(),
                      })
                    : t("composer.stopRecording")
                }
                className={`grid h-11 w-11 shrink-0 place-items-center rounded-full bg-signal text-accent-ink transition-colors motion-reduce:transition-none hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper active:scale-[0.97] motion-reduce:active:scale-100 ${
                  voiceElapsedMs < MIN_RECORDING_MS ? "opacity-70" : ""
                }`}
              >
                <SendIcon className="h-5 w-5" />
              </button>
            </div>
          ) : (
            <>
              <div
                className={`flex min-w-0 flex-1 items-end rounded-[var(--radius-composer)] bg-paper-raised transition-colors md:border md:focus-within:border-signal md:focus-within:ring-2 md:focus-within:ring-signal md:focus-within:ring-offset-2 md:focus-within:ring-offset-paper ${
                  dragActive ? "max-md:bg-paper-sunk md:border-signal" : "md:border-rule"
                }`}
              >
            <textarea
              ref={textareaRef}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setMentionClosed(false);
                dirtyDraftRef.current = true;
                onTyping();
              }}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              rows={1}
              placeholder={
                editing
                  ? t("composer.editMessage")
                  : t("composer.writeMessage")
              }
              aria-label={
                editing ? t("composer.editMessageText") : t("composer.messageText")
              }
              aria-autocomplete="list"
              aria-haspopup="listbox"
              aria-expanded={showMentions}
              aria-controls={showMentions ? mentionListId : undefined}
              aria-activedescendant={
                showMentions && mentionOptionCount > 0
                  ? mentionOptionId(activeMentionIndex)
                  : undefined
              }
              maxLength={65536}
              disabled={pending}
              className="block min-h-11 min-w-[4rem] max-h-[7.5rem] flex-1 resize-none border-0 bg-transparent py-[11px] pl-3 pr-1 text-message leading-[22px] text-ink placeholder:text-moss focus-visible:outline-none disabled:opacity-60 max-md:order-1 max-md:pr-0 max-md:text-[16px]"
            />
            <button
              ref={emojiButtonRef}
              type="button"
              onClick={() => {
                setAttachMenuOpen(false);
                setEmojiOpen((value) => !value);
              }}
              aria-label="Emoji"
              title="Emoji"
              aria-expanded={emojiOpen}
              aria-haspopup="dialog"
              className={`${GHOST_ICON_BUTTON} max-md:order-2 ${hasComposerMenu ? "hidden md:grid" : ""}`}
            >
              <SmileIcon className="h-5 w-5" />
            </button>
            {canAttachMedia ? (
              <>
                <button
                  type="button"
                  onClick={() => mediaInputRef.current?.click()}
                  aria-label="Photo and video"
                  title="Photo and video"
                  className={`${GHOST_ICON_BUTTON} hidden md:grid`}
                >
                  <ImageIcon className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  aria-label={t("composer.camera")}
                  title={t("composer.camera")}
                  className={`${GHOST_ICON_BUTTON} max-md:order-3 md:hidden`}
                >
                  <ImageIcon className="h-5 w-5" />
                </button>
              </>
            ) : null}
            {hasComposerMenu ? (
              <button
                ref={attachButtonRef}
                type="button"
                onClick={() => {
                  setEmojiOpen(false);
                  setAttachMenuOpen((value) => !value);
                }}
                aria-label={canAttach ? t("composer.attach") : "More composer actions"}
                title={canAttach ? t("composer.attach") : "More composer actions"}
                aria-expanded={attachMenuOpen}
                aria-haspopup="dialog"
                className={`${GHOST_ICON_BUTTON} max-md:order-2`}
              >
                {canAttach ? (
                  <PaperclipIcon className="h-5 w-5" />
                ) : (
                  <PlusIcon className="h-5 w-5" />
                )}
              </button>
            ) : null}
          </div>

          {canPoll ? (
            <button
              type="button"
              onClick={() => setPollOpen(true)}
              aria-label={t("composer.poll")}
              title={t("composer.poll")}
              className={`${GHOST_ICON_BUTTON} hidden sm:grid`}
            >
              <PollIcon className="h-5 w-5" />
            </button>
          ) : null}

          {onSchedule && !editing ? (
            <div
              className={`relative shrink-0 [&>div]:top-auto [&>div]:bottom-full [&>div]:mt-0 [&>div]:mb-1 ${
                scheduleOpen ? "block" : "hidden md:block"
              }`}
            >
              <button
                type="button"
                disabled={!canSend}
                onClick={() => {
                  setAttachMenuOpen(false);
                  setEmojiOpen(false);
                  setScheduleOpen((value) => !value);
                }}
                aria-label={t("composer.sendLater")}
                aria-expanded={scheduleOpen}
                aria-haspopup="dialog"
                className={`${GHOST_ICON_BUTTON} max-md:hidden`}
              >
                <ClockIcon className="h-5 w-5" />
              </button>
              <ScheduleMenu
                open={scheduleOpen}
                onClose={() => setScheduleOpen(false)}
                onPick={(at) => submitScheduled(at)}
                label="Schedule send"
                disabled={!canSend}
              />
            </div>
          ) : null}

          {editing || hasContent ? (
            <button
              type="submit"
              disabled={!canSend}
              aria-label={
                editing
                  ? t("composer.saveEdit")
                  : kindOverride === "audio" && voiceNoteMeta
                    ? t("composer.sendVoiceNote")
                    : t("composer.sendMessage")
              }
              title={
                editing
                  ? t("composer.saveEdit")
                  : kindOverride === "audio" && voiceNoteMeta
                    ? t("composer.sendVoiceNote")
                    : t("composer.sendMessage")
              }
              className={`grid h-11 w-11 shrink-0 place-items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper active:scale-[0.97] disabled:cursor-not-allowed disabled:active:scale-100 ${
                canSend
                  ? "bg-signal text-accent-ink hover:bg-accent-hover"
                  : "bg-paper-raised text-moss opacity-60 max-md:opacity-100 md:border md:border-rule"
              }`}
            >
              {editing ? (
                <CheckIcon className="h-5 w-5" />
              ) : (
                <SendIcon className="h-5 w-5" />
              )}
            </button>
          ) : showActionMic ? (
            <button
              type="button"
              onClick={() => void startVoiceRecording()}
              disabled={pending}
              aria-label={t("composer.recordVoiceNote")}
              title={t("composer.recordVoiceNote")}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full border-0 bg-signal text-accent-ink transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 md:border md:border-rule md:bg-paper-raised md:text-moss md:hover:bg-paper-sunk md:hover:text-ink"
            >
              <MicIcon className="h-5 w-5" />
            </button>
          ) : (
            <button
              type="submit"
              disabled
              aria-label={t("composer.sendMessage")}
              title={t("composer.sendMessage")}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full border-0 bg-paper-raised text-moss opacity-40 md:border md:border-rule"
            >
              <SendIcon className="h-5 w-5" />
            </button>
          )}
            </>
          )}
        </div>

        {voice && voiceMinHint ? (
          <p
            role="status"
            className="mx-auto w-full max-w-3xl px-4 pt-1 text-micro leading-4 text-danger"
          >
            {t("composer.recordingMinHint", { seconds: formatMinSeconds() })}
          </p>
        ) : null}

        {voiceNotice ? (
          <p
            role="status"
            className="mx-auto w-full max-w-3xl px-4 pt-1 text-micro leading-4 text-moss"
          >
            {voiceNotice}
          </p>
        ) : null}

        {pollsReadOnly && !canPoll ? (
          <p className="mx-auto w-full max-w-3xl px-4 pt-1 pb-1 text-micro leading-4 text-moss">
            {t("composer.pollsReadOnly")}
          </p>
        ) : null}

        {limitsOpen && limitations.length > 0 ? (
          <div className="mx-auto w-full max-w-3xl px-4 pt-1 pb-1">
            <div className="border-t border-rule pt-2 text-micro leading-4 text-moss">
              <p className="font-medium text-ink">Not available on this source</p>
              <p>{limitations.join(", ")}. The controls are hidden rather than failing after the fact.</p>
            </div>
          </div>
        ) : null}

        {error ? (
          <p
            role="alert"
            className="mx-auto w-full max-w-3xl px-4 pt-1 pb-1 text-micro leading-4 text-danger"
          >
            {error}
          </p>
        ) : null}

        {canAttach ? (
          <>
            <input
              ref={fileInputRef}
              type="file"
              className="sr-only"
              onChange={(event) => handleFile(event)}
              accept={accept}
              tabIndex={-1}
            />
            <input
              ref={mediaInputRef}
              type="file"
              className="sr-only"
              onChange={(event) => handleFile(event)}
              accept={mediaAccept}
              tabIndex={-1}
            />
            <input
              ref={cameraInputRef}
              type="file"
              className="sr-only"
              onChange={(event) => handleFile(event)}
              accept={mediaAccept}
              capture="environment"
              tabIndex={-1}
            />
          </>
        ) : null}
        {capabilities.stickers ? (
          <input
            ref={stickerInputRef}
            type="file"
            className="sr-only"
            accept="image/*"
            onChange={(event) => handleFile(event, "sticker")}
            tabIndex={-1}
          />
        ) : null}

        {attachMenuOpen ? (
          <div
            ref={attachMenuRef}
            role="dialog"
            aria-label={canAttach ? t("composer.attach") : "More composer actions"}
            className="absolute bottom-full left-2 right-2 z-30 mb-2 rounded-[var(--radius-sheet)] border border-edge bg-paper-raised p-2.5 shadow-[var(--shadow-card)] sm:left-2 sm:right-auto sm:w-80"
          >
            <div className="grid grid-cols-3 gap-1">
              <ComposerMenuTile
                icon={<SmileIcon className="h-5 w-5" />}
                label="Emoji"
                onClick={() => {
                  setAttachMenuOpen(false);
                  setEmojiOpen(true);
                }}
              />
              {canAttachMedia ? (
                <ComposerMenuTile
                  icon={<ImageIcon className="h-5 w-5" />}
                  label="Photo and video"
                  onClick={() => {
                    setAttachMenuOpen(false);
                    mediaInputRef.current?.click();
                  }}
                />
              ) : null}
              {canAttachDocuments ? (
                <ComposerMenuTile
                  icon={<PaperclipIcon className="h-5 w-5" />}
                  label={t("composer.attach")}
                  onClick={() => {
                    setAttachMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                />
              ) : null}
              {capabilities.stickers ? (
                <ComposerMenuTile
                  icon={<StickerIcon className="h-5 w-5" />}
                  label={t("composer.sticker")}
                  onClick={() => {
                    setAttachMenuOpen(false);
                    stickerInputRef.current?.click();
                  }}
                />
              ) : null}
              {canVoiceNotes ? (
                <ComposerMenuTile
                  icon={<MicIcon className="h-5 w-5" />}
                  label={t("composer.voiceNote")}
                  disabled={voice !== null || pending}
                  onClick={() => {
                    setAttachMenuOpen(false);
                    void startVoiceRecording();
                  }}
                />
              ) : null}
              {canPoll ? (
                <ComposerMenuTile
                  icon={<PollIcon className="h-5 w-5" />}
                  label={t("composer.poll")}
                  onClick={() => {
                    setAttachMenuOpen(false);
                    setPollOpen(true);
                  }}
                />
              ) : null}
              {onSchedule && !editing ? (
                <ComposerMenuTile
                  icon={<ClockIcon className="h-5 w-5" />}
                  label={t("composer.sendLater")}
                  disabled={!canSend}
                  onClick={() => {
                    setAttachMenuOpen(false);
                    setScheduleOpen(true);
                  }}
                />
              ) : null}
              {limitations.length > 0 ? (
                <ComposerMenuTile
                  icon={<PlusIcon className="h-5 w-5" />}
                  label="Limits"
                  title="What this source does not support"
                  expanded={limitsOpen}
                  onClick={() => {
                    setLimitsOpen((value) => !value);
                    setAttachMenuOpen(false);
                  }}
                />
              ) : null}
            </div>
          </div>
        ) : null}

        {emojiOpen ? (
          <div
            ref={emojiMenuRef}
            role="dialog"
            aria-label="Emoji"
            className="absolute bottom-full left-2 right-2 z-30 mb-2 max-h-64 overflow-y-auto rounded-[var(--radius-sheet)] border border-edge bg-paper-raised p-2 shadow-[var(--shadow-card)] sm:left-auto sm:right-2 sm:w-80"
          >
            <div className="grid grid-cols-6 gap-1 sm:grid-cols-7">
              {composerEmojis.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => insertEmoji(emoji)}
                  aria-label={`Insert ${emoji}`}
                  className="grid h-11 w-11 place-items-center rounded-full text-xl transition-colors hover:bg-paper-sunk focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal active:scale-[0.97]"
                >
                  <span aria-hidden="true">{emoji}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </form>

      {onCreatePoll ? (
        <PollComposer
          open={pollOpen}
          onClose={() => setPollOpen(false)}
          source={source}
          capabilities={capabilities}
          onCreate={onCreatePoll}
        />
      ) : null}
    </>
  );
}
