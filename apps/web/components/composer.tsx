"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import type {
  ChatParticipant,
  MediaKind,
  Message,
} from "@ppipac/contracts";

import { Button } from "@/components/ui/button";
import { ScheduleMenu } from "@/components/schedule-menu";
import {
  ClockIcon,
  CloseIcon,
  FileIcon,
  LockIcon,
  MicIcon,
  PaperclipIcon,
  PollIcon,
  SendIcon,
  StickerIcon,
  ThreadIcon,
} from "@/components/ui/icons";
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
import { formatBytes } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { mediaKindForFile } from "@/lib/media";
import {
  containsMentionToken,
  insertMentionAtQuery,
  usableMentionName,
} from "@/lib/mentions";
import { usePreferences } from "@/lib/use-preferences";

export interface ComposerSendInput {
  text: string;
  file: File | null;
  viewOnce: boolean;
  replyTo: string | null;
  kind: MediaKind | null;
  threadId: string | null;
  mentions?: string[];
  mentionAll?: boolean;
  onProgress: (percent: number) => void;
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
  editing: Message | null;
  threadId?: string | null;
  draftKey?: string;
  onCancelReply: () => void;
  onCancelEdit: () => void;
  onSend: (input: ComposerSendInput) => Promise<boolean>;
  /** Queue the same input for later; absent when scheduling is unavailable. */
  onSchedule?: (input: ComposerSendInput, at: Date) => Promise<boolean>;
  onSaveEdit: (text: string) => Promise<boolean>;
  onCreatePoll?: (request: PollCreateRequest) => Promise<void>;
  onTyping: () => void;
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
  startedAt: number;
  cancelled: boolean;
}

function formatDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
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
  editing,
  threadId = null,
  draftKey,
  onCancelReply,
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
  const [file, setFile] = useState<File | null>(null);
  const [kindOverride, setKindOverride] = useState<MediaKind | null>(null);
  const [viewOnce, setViewOnce] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [mentionRefs, setMentionRefs] = useState<Record<string, string>>({});
  const [mentionAllSelected, setMentionAllSelected] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pollOpen, setPollOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [limitsOpen, setLimitsOpen] = useState(false);
  const [voice, setVoice] = useState<VoiceRecording | null>(null);
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const stickerInputRef = useRef<HTMLInputElement>(null);
  const loadedDraftRef = useRef<string | null>(null);
  const dirtyDraftRef = useRef(false);
  const voiceRef = useRef<VoiceRecording | null>(null);

  useEffect(() => {
    if (!draftKey || loadedDraftRef.current === draftKey) return;
    loadedDraftRef.current = draftKey;
    const draft = readDraft(draftKey);
    if (draft) setText((current) => (current ? current : draft));
  }, [draftKey]);

  useEffect(() => {
    if (!draftKey || editing || !dirtyDraftRef.current) return;
    writeDraft(draftKey, text);
  }, [draftKey, editing, text]);

  useEffect(() => {
    if (!editing) return;
    setText(editing.text ?? "");
    setFile(null);
    setKindOverride(null);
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

  const canAttach = capabilities.media || capabilities.attachments;
  const canAttachMedia = capabilities.media;
  const canAttachDocuments = capabilities.attachments;
  const canPoll =
    Boolean(onCreatePoll) &&
    canCreatePollInChat(capabilities, nativePolls, source);
  const pollsReadOnly = pollCreationReadOnly(capabilities);
  const limitations = capabilityLimitations(capabilities);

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
    mentionQuery !== null && (mentionSuggestions.length > 0 || showMentionAll);

  function chooseMention(participant: ChatParticipant) {
    const label = usableMentionName(participant);
    if (!label) return;
    const nextText = insertMentionAtQuery(text, label);
    if (nextText === null) return;
    setText(nextText);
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
    requestAnimationFrame(() => textareaRef.current?.focus());
  }

  function activeMentions(): string[] {
    return Object.entries(mentionRefs)
      .filter(([, name]) => containsMentionToken(text, name))
      .map(([id]) => id);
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

    setPending(true);
    setProgress(file ? 0 : null);
    const mentions = activeMentions();
    const mentionAllValue =
      mentionAllSelected && /(^|\s)@all(?=\s|$)/i.test(value);
    try {
      const accepted = await onSend({
        text: value,
        file,
        viewOnce: file ? viewOnce : false,
        replyTo: replyTo?.id ?? null,
        kind: kindOverride,
        threadId,
        ...(mentions.length > 0 ? { mentions } : {}),
        ...(mentionAllValue ? { mentionAll: true } : {}),
        onProgress: (percent) => setProgress(percent),
      });
      if (accepted) {
        setText("");
        setFile(null);
        setKindOverride(null);
        setViewOnce(false);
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
      setPending(false);
      setProgress(null);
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
    try {
      const accepted = await onSchedule(
        {
          text: text.trim(),
          file,
          viewOnce: file ? viewOnce : false,
          replyTo: replyTo?.id ?? null,
          kind: kindOverride,
          threadId,
          ...(mentions.length > 0 ? { mentions } : {}),
          ...(mentionAllValue ? { mentionAll: true } : {}),
          onProgress: (percent) => setProgress(percent),
        },
        at,
      );
      if (accepted) {
        setText("");
        setFile(null);
        setKindOverride(null);
        setViewOnce(false);
        setMentionRefs({});
        setMentionAllSelected(false);
        dirtyDraftRef.current = false;
        writeDraft(draftKey, "");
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

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey) return;
    if (event.nativeEvent.isComposing) return;
    event.preventDefault();
    void submit();
  }

  function handleFile(
    event: ChangeEvent<HTMLInputElement>,
    kind: MediaKind | null = null,
  ) {
    const selected = event.target.files?.[0] ?? null;
    setFile(selected);
    setKindOverride(kind);
    setViewOnce(false);
    setError(null);
    event.target.value = "";
  }

  /* ----------------------------------------------------------- voice notes */

  useEffect(() => {
    if (!voice) return;
    setVoiceSeconds(0);
    const timer = window.setInterval(() => {
      setVoiceSeconds(Math.floor((Date.now() - voice.startedAt) / 1000));
    }, 250);
    return () => window.clearInterval(timer);
  }, [voice]);

  // Leaving the chat (or the page) must not leave the microphone open.
  useEffect(() => {
    return () => {
      const current = voiceRef.current;
      if (!current) return;
      current.cancelled = true;
      if (current.recorder.state !== "inactive") current.recorder.stop();
      current.stream.getTracks().forEach((track) => track.stop());
      voiceRef.current = null;
    };
  }, []);

  async function startVoiceRecording() {
    setError(null);
    if (!recordingSupported()) {
      setError(t("composer.recordingUnsupported"));
      return;
    }
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = preferredAudioType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      const current: VoiceRecording = {
        recorder,
        stream,
        chunks: [],
        startedAt: Date.now(),
        cancelled: false,
      };

      recorder.addEventListener("dataavailable", (event) => {
        if (event.data.size > 0) current.chunks.push(event.data);
      });
      recorder.addEventListener("stop", () => {
        stream?.getTracks().forEach((track) => track.stop());
        if (current.cancelled) return;
        const type = recorder.mimeType || mimeType || "audio/webm";
        const extension = type.includes("ogg")
          ? "ogg"
          : type.includes("mp4")
            ? "m4a"
            : "webm";
        const blob = new Blob(current.chunks, { type });
        if (blob.size === 0) {
          setVoice(null);
          setError(t("composer.recordingEmpty"));
          return;
        }
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        setFile(
          new File([blob], `voice-note-${stamp}.${extension}`, { type }),
        );
        setKindOverride("audio");
        setViewOnce(false);
        voiceRef.current = null;
        setVoice(null);
      });

      recorder.start(250);
      voiceRef.current = current;
      setVoice(current);
    } catch (cause) {
      stream?.getTracks().forEach((track) => track.stop());
      const denied =
        cause instanceof DOMException &&
        (cause.name === "NotAllowedError" || cause.name === "SecurityError");
      setError(
        denied ? t("composer.micDenied") : t("composer.recordingFailed"),
      );
    }
  }

  function stopVoiceRecording() {
    if (!voice) return;
    if (voice.recorder.state !== "inactive") voice.recorder.stop();
  }

  function cancelVoiceRecording() {
    if (!voice) return;
    voice.cancelled = true;
    if (voice.recorder.state !== "inactive") voice.recorder.stop();
    voice.stream.getTracks().forEach((track) => track.stop());
    voiceRef.current = null;
    setVoice(null);
    setVoiceSeconds(0);
  }

  const attachKind = file ? kindOverride ?? mediaKindForFile(file) : null;
  const canViewOnce =
    source === "whatsapp" &&
    (attachKind === "image" ||
      attachKind === "video" ||
      attachKind === "audio");
  const accept = [
    canAttachMedia ? "image/*,video/*,audio/*" : "",
    canAttachDocuments
      ? ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip"
      : "",
  ]
    .filter(Boolean)
    .join(",");

  if (locked) {
    return (
      <div className="flex shrink-0 items-center gap-3 border-t border-outline-variant bg-surface px-4 py-4 text-body-medium text-on-surface-variant">
        <LockIcon className="h-4 w-4 shrink-0" />
        <p>The vault is locked. Unlock to read and send messages.</p>
      </div>
    );
  }

  if (!capabilities.text) {
    return (
      <div className="flex shrink-0 items-center gap-3 border-t border-outline-variant bg-surface px-4 py-4 text-body-medium text-on-surface-variant">
        <p>This source does not advertise text messages. Sending is unavailable.</p>
      </div>
    );
  }

  return (
    <>
      <form
        onSubmit={handleSubmit}
        className="shrink-0 border-t border-outline-variant bg-surface px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4"
      >
        {threadId ? (
          <div className="mb-2 flex items-center gap-2 rounded-md border-l-2 border-primary bg-surface-container-high px-3 py-2">
            <ThreadIcon className="h-4 w-4 text-on-surface-variant" />
            <p className="text-label-medium text-on-surface">
              Replying in thread
              <span className="ml-1.5 font-normal text-on-surface-variant">
                The message stays with this thread.
              </span>
            </p>
          </div>
        ) : null}

        {editing ? (
          <div className="mb-2 flex items-start gap-2 rounded-md border-l-2 border-primary bg-surface-container-high px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-label-medium text-on-surface">Editing message</p>
              <p className="truncate text-body-small text-on-surface-variant">{editing.text ?? ""}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                onCancelEdit();
                setText("");
                setError(null);
              }}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-on-surface-variant hover:text-on-surface max-md:h-12 max-md:w-12"
              aria-label={t("composer.cancelEdit")}
            >
              <CloseIcon className="h-4 w-4" />
            </button>
          </div>
        ) : null}

        {voice ? (
          <div className="mb-2 flex items-center gap-2 rounded-md border border-error bg-error-container px-3 py-2 text-on-error-container">
            <span className="m3-loading-dot h-2.5 w-2.5 rounded-full bg-error" />
            <span className="text-label-large tabular-nums">
              {t("composer.recording")} {formatDuration(voiceSeconds)}
            </span>
            <span className="min-w-0 flex-1 text-body-small">
              {t("composer.recordingHint")}
            </span>
            <button
              type="button"
              onClick={stopVoiceRecording}
              className="m3-state inline-flex min-h-10 items-center gap-2 rounded-full bg-primary px-4 text-label-large text-on-primary max-md:min-h-12"
            >
              <span className="h-2 w-2 rounded-xs bg-on-primary" />
              {t("composer.stopRecording")}
            </button>
            <button
              type="button"
              onClick={cancelVoiceRecording}
              className="grid h-10 w-10 place-items-center rounded-full text-on-error-container max-md:h-12 max-md:w-12"
              aria-label={t("composer.cancelRecording")}
            >
              <CloseIcon className="h-4 w-4" />
            </button>
          </div>
        ) : null}

        {!editing && replyTo && capabilities.replies ? (
          <div className="mb-2 flex items-start gap-2 rounded-md border-l-2 border-outline-variant bg-surface-container-high px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-label-medium text-on-surface">
                Replying to {replyTo.direction === "outgoing" ? "yourself" : chatTitle}
              </p>
              <p className="truncate text-body-small text-on-surface-variant">
                {replyTo.text ?? "Attachment"}
              </p>
            </div>
            <button
              type="button"
              onClick={onCancelReply}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-on-surface-variant hover:text-on-surface max-md:h-12 max-md:w-12"
              aria-label={t("composer.cancelReply")}
            >
              <CloseIcon className="h-4 w-4" />
            </button>
          </div>
        ) : null}

        {file ? (
          <div className="mb-2 rounded-md border border-outline-variant bg-surface-container-high px-3 py-2">
            <div className="flex items-center gap-2">
              <FileIcon className="h-4 w-4 shrink-0 text-on-surface-variant" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-label-large text-on-surface">{file.name}</p>
                <p className="text-label-small text-on-surface-variant">
                  {formatBytes(file.size)} ·{" "}
                  {kindOverride === "audio"
                    ? "Voice note"
                    : kindOverride === "sticker"
                      ? "Sticker"
                      : attachKind}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setFile(null);
                  setKindOverride(null);
                  setViewOnce(false);
                }}
                className="grid h-10 w-10 place-items-center rounded-full text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface max-md:h-12 max-md:w-12"
                aria-label={t("composer.removeAttachment")}
              >
                <CloseIcon className="h-4 w-4" />
              </button>
            </div>
            {canViewOnce ? (
              <label className="mt-2 flex items-center gap-2 text-body-small text-on-surface-variant">
                <input
                  type="checkbox"
                  checked={viewOnce}
                  onChange={(event) => setViewOnce(event.target.checked)}
                  className="h-4 w-4 accent-primary"
                />
                Send as view once
              </label>
            ) : null}
          </div>
        ) : null}

        {source === "local" ? (
          <p className="mb-1 text-label-small text-on-surface-variant">
            <span className="font-medium text-on-surface">Stays on this server.</span>{" "}
            {capabilities.media
              ? "Photos are copied to the other account's vault."
              : "Text only: attachments are not copied to other accounts."}
          </p>
        ) : null}

        {showMentions ? (
          <div
            role="listbox"
            aria-label={t("composer.mentions")}
            className="relative"
          >
            <div
              className="m3-menu absolute bottom-1 left-0 z-20 max-h-52 w-full overflow-y-auto py-2"
              style={{ "--m3-menu-origin": "bottom left" } as React.CSSProperties}
            >
              {mentionSuggestions.map((participant) => (
                <button
                  key={participant.id}
                  type="button"
                  role="option"
                  aria-selected={false}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => chooseMention(participant)}
                  className="m3-state flex min-h-12 w-full items-center justify-between gap-3 px-3 text-left text-body-large text-on-surface"
                >
                  <span className="truncate">
                    {usableMentionName(participant) ?? participant.id}
                  </span>
                  {participant.phone_number ? (
                    <span className="shrink-0 text-label-medium text-on-surface-variant">
                      {participant.phone_number}
                    </span>
                  ) : null}
                </button>
              ))}
              {showMentionAll ? (
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={chooseMentionAll}
                  className="m3-state flex min-h-12 w-full items-center gap-2 px-3 text-left text-body-large text-on-surface"
                >
                  @all
                  <span className="text-label-medium text-on-surface-variant">
                    {t("composer.mentionAll")}
                  </span>
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className="flex items-end gap-2 rounded-[var(--md-sys-shape-corner-extra-large)] border border-outline bg-surface-container-high px-3 py-1 focus-within:border-primary focus-within:shadow-[inset_0_0_0_1px_var(--md-sys-color-primary)]">
          <textarea
            ref={textareaRef}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              dirtyDraftRef.current = true;
              onTyping();
            }}
            onKeyDown={handleKeyDown}
            rows={1}
            placeholder={
              editing
                ? t("composer.editMessage")
                : t("composer.writeMessage")
            }
            aria-label={
              editing ? t("composer.editMessageText") : t("composer.messageText")
            }
            maxLength={65536}
            disabled={pending}
            className="block max-h-52 min-h-12 w-full resize-none border-0 bg-transparent px-1 py-3 text-body-large text-on-surface placeholder:text-on-surface-variant focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary disabled:opacity-38"
          />
          {onSchedule && !editing ? (
            <div className="relative mb-0.5 shrink-0">
              <button
                type="button"
                disabled={!canSend}
                onClick={() => setScheduleOpen((value) => !value)}
                aria-label={t("composer.sendLater")}
                aria-expanded={scheduleOpen}
                aria-haspopup="dialog"
                className="grid h-10 w-10 place-items-center rounded-full text-on-surface-variant hover:text-on-surface disabled:opacity-38 max-md:h-12 max-md:w-12"
              >
                <ClockIcon className="h-4 w-4" />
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
          <Button
            type="submit"
            variant="primary"
            className="mb-0.5 shrink-0"
            disabled={!canSend}
            aria-label={
              editing ? t("composer.saveEdit") : t("composer.sendMessage")
            }
          >
            <SendIcon className="h-4 w-4" />
            <span className="hidden sm:inline">
              {editing ? t("composer.saveEdit") : t("composer.sendMessage")}
            </span>
          </Button>
        </div>

        {progress !== null ? (
          <div className="mt-1.5 flex items-center gap-2" aria-live="polite">
            <div
              className="h-1 flex-1 overflow-hidden rounded-full bg-surface-container-highest"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
              aria-label="Upload progress"
            >
              <div
                className="m3-progress-bar h-full rounded-full bg-primary"
                style={{ width: `${progress}%` }}
              />
            </div>
            <span className="w-24 text-right text-label-small tabular-nums text-on-surface-variant">
              Uploading {progress}%
            </span>
          </div>
        ) : (
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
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
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex min-h-10 items-center gap-2 rounded-full px-3 text-label-large text-on-surface-variant hover:text-on-surface max-md:min-h-12"
                  >
                    <PaperclipIcon className="h-4 w-4" />
                    {t("composer.attach")}
                  </button>
                </>
              ) : null}

              {capabilities.voice && voiceNotesAllowed ? (
                <button
                  type="button"
                  onClick={startVoiceRecording}
                  disabled={voice !== null || pending}
                  className="inline-flex min-h-10 items-center gap-2 rounded-full px-3 text-label-large text-on-surface-variant hover:text-on-surface disabled:opacity-38 max-md:min-h-12"
                  title={t("composer.recordVoiceNote")}
                >
                  <MicIcon className="h-4 w-4" />
                  {t("composer.voiceNote")}
                </button>
              ) : null}

              {capabilities.stickers ? (
                <>
                  <input
                    ref={stickerInputRef}
                    type="file"
                    className="sr-only"
                    accept="image/*"
                    onChange={(event) => handleFile(event, "sticker")}
                    tabIndex={-1}
                  />
                  <button
                    type="button"
                    onClick={() => stickerInputRef.current?.click()}
                    className="inline-flex min-h-10 items-center gap-2 rounded-full px-3 text-label-large text-on-surface-variant hover:text-on-surface max-md:min-h-12"
                    title="Upload an image as a sticker."
                  >
                    <StickerIcon className="h-4 w-4" />
                    {t("composer.sticker")}
                  </button>
                </>
              ) : null}

              {canPoll ? (
                <button
                  type="button"
                  onClick={() => setPollOpen(true)}
                  className="inline-flex min-h-10 items-center gap-2 rounded-full px-3 text-label-large text-on-surface-variant hover:text-on-surface max-md:min-h-12"
                >
                  <PollIcon className="h-4 w-4" />
                  {t("composer.poll")}
                </button>
              ) : null}

              {limitations.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setLimitsOpen((value) => !value)}
                  aria-expanded={limitsOpen}
                  className="inline-flex min-h-10 items-center gap-1 rounded-full px-3 text-label-medium text-on-surface-variant hover:text-on-surface max-md:min-h-12"
                  title="What this source does not support"
                >
                  Limits
                </button>
              ) : null}
            </div>
            <span className="hidden text-label-small text-on-surface-variant sm:inline">
              Enter sends · Shift+Enter for a new line
            </span>
            <span className="text-label-small text-on-surface-variant sm:hidden">Enter sends</span>
          </div>
        )}

        {pollsReadOnly && !canPoll ? (
          <p className="mt-1.5 text-label-small text-on-surface-variant">
            {t("composer.pollsReadOnly")}
          </p>
        ) : null}

        {limitsOpen && limitations.length > 0 ? (
          <div className="mt-2 border-t border-outline-variant pt-2 text-label-small text-on-surface-variant">
            <p className="font-medium text-on-surface">Not available on this source</p>
            <p>{limitations.join(", ")}. The controls are hidden rather than failing after the fact.</p>
          </div>
        ) : null}

        {error ? (
          <p role="alert" className="mt-1.5 text-label-small text-error">
            {error}
          </p>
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
