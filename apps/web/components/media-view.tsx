"use client";

import {
  useEffect,
  useId,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type ButtonHTMLAttributes,
  type ChangeEvent,
  type ReactNode,
} from "react";
import type { MediaKind, Message } from "@ppipac/contracts";

import { MediaLightbox } from "@/components/media-lightbox";
import {
  MEDIA_MAX_WIDTH,
  downloadFileName,
  fitMediaBox,
  formatClock,
  isPlaceholderMedia,
  mediaAspectRatio,
  mediaErrorCopyKey,
  mediaFileCardCopy,
  mediaWaveform,
  placeholderCardBox,
  triggerDownload,
  type MediaBox,
} from "@/components/media-helpers";
import {
  registerViewerItem,
  useViewerQueue,
  viewerKeyForMessage,
  type ViewerMediaItem,
} from "@/components/media-viewer-queue";
import {
  AlertIcon,
  DownloadIcon,
  EyeIcon,
  FileIcon,
  ImageIcon,
  MicIcon,
  PauseIcon,
  PlayIcon,
  RetryIcon,
} from "@/components/ui/icons";
import { ApiError, api, apiErrorCode } from "@/lib/api";
import {
  TRANSCRIPT_MAX_POLLS,
  TRANSCRIPT_POLL_INTERVAL_MS,
  canTranscribeMessage,
  copyTranscriptText,
  initialTranscriptUiState,
  mediaViewOnceState,
  pollTranscript,
  previewThumbnailAvailable,
  transcriptResultUpdate,
  transcriptUiReducer,
  voiceTranscriptState,
  type TranscriptErrorKind,
  type TranscriptStatus,
  type TranscriptUiState,
} from "@/lib/media";
import { SLOW_FILE_MS, mediaErrorKey } from "@/lib/drive-offload";
import { formatDuration, mediaKindLabel } from "@/lib/format";
import { useI18n } from "@/lib/i18n/provider";
import type { TranslationKey } from "@/lib/i18n";
import { outboxUploads } from "@/lib/outbox-upload";
import {
  buildTranscriptSharePayload,
  shareOrCopy,
} from "@/lib/share";
import { usePreferences } from "@/lib/use-preferences";

type MediaStatus = "idle" | "loading" | "ready" | "gone" | "locked" | "error";

interface MediaViewProps {
  message: Message;
  senderLabel: string;
  onUpdated: (message: Message) => void;
  /** Album grid cells use the same loader in a square tile. */
  presentation?: "bubble" | "tile";
  /** Hide the filename/dimensions caption under a media bubble. */
  hideCaption?: boolean;
}

const BUBBLE_CARD =
  "rounded-[12px] border border-[color-mix(in_srgb,currentColor_18%,transparent)] bg-[color-mix(in_srgb,currentColor_6%,transparent)]";
const BUBBLE_SURFACE = "bg-[color-mix(in_srgb,currentColor_8%,transparent)]";
const BUBBLE_MUTED = "media-bubble-muted";
const BUBBLE_BUTTON =
  "inline-flex min-h-11 select-none items-center justify-center gap-1.5 rounded-[12px] border border-[color-mix(in_srgb,currentColor_28%,transparent)] bg-[color-mix(in_srgb,currentColor_6%,transparent)] px-3.5 text-[13px] font-medium leading-5 text-current transition-colors motion-reduce:transition-none hover:bg-[color-mix(in_srgb,currentColor_12%,transparent)] active:scale-[0.97] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:currentColor] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-paper)] disabled:cursor-not-allowed disabled:opacity-45 disabled:active:scale-100";

function isGone(error: unknown): boolean {
  return error instanceof ApiError && error.kind === "gone";
}

function isLocked(error: unknown): boolean {
  return error instanceof ApiError && error.kind === "locked";
}

function kindIconFor(kind: MediaKind) {
  switch (kind) {
    case "video":
      return PlayIcon;
    case "audio":
      return MicIcon;
    case "document":
      return FileIcon;
    case "sticker":
    case "image":
      return ImageIcon;
  }
}

function MaximizeIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5" />
    </svg>
  );
}

function BubbleButton({
  children,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode }) {
  return (
    <button type="button" className={`${BUBBLE_BUTTON} ${className}`} {...props}>
      {children}
    </button>
  );
}

/** A file that cannot be had right now: why, and another try. */
export function MediaProblem({
  text,
  preview = null,
  busy,
  onRetry,
}: {
  text: string;
  preview?: { url: string; alt: string } | null;
  busy: boolean;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  return (
    <div
      role="status"
      className={`w-full max-w-[260px] min-h-16 space-y-2 overflow-hidden p-2.5 text-[13px] leading-5 ${BUBBLE_CARD}`}
    >
      {preview ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={preview.url}
          alt={preview.alt}
          className="block max-h-60 w-auto max-w-full rounded-[8px] object-contain"
        />
      ) : (
        <span
          className={`grid h-9 w-9 shrink-0 place-items-center rounded-[8px] ${BUBBLE_SURFACE}`}
        >
          <AlertIcon className="h-4 w-4" />
        </span>
      )}
      <p className="break-words text-current">
        {text}
      </p>
      <BubbleButton onClick={onRetry} disabled={busy}>
        <RetryIcon className="h-4 w-4" />
        {t("common.tryAgain")}
      </BubbleButton>
    </div>
  );
}

function SlowFileNote({ onMedia = false }: { onMedia?: boolean }) {
  const { t } = useI18n();
  return (
    <p
      role="status"
      className={`text-center text-[11px] leading-4 ${
        onMedia ? "text-white/85" : BUBBLE_MUTED
      }`}
    >
      {t("settings.backupDrive.offload.file.slow")}
    </p>
  );
}

function MediaProgressBar({
  percent,
  label,
  tone = "bubble",
  className = "",
}: {
  percent: number | null;
  label: string;
  tone?: "bubble" | "onMedia";
  className?: string;
}) {
  const clamped =
    percent === null
      ? null
      : Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <span
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={clamped ?? undefined}
      aria-valuetext={clamped === null ? label : `${clamped}%`}
      className={`block h-[3px] w-full overflow-hidden rounded-full ${
        tone === "onMedia"
          ? "bg-white/20"
          : "bg-[color-mix(in_srgb,currentColor_18%,transparent)]"
      } ${className}`}
    >
      <span
        className={`block h-full rounded-full ${
          tone === "onMedia"
            ? "bg-[var(--color-viewer-ink)]"
            : "bg-current"
        } ${clamped === null ? "w-1/2 animate-pulse motion-reduce:animate-none" : ""}`}
        style={clamped === null ? undefined : { width: `${clamped}%` }}
      />
    </span>
  );
}

function MediaUploadProgress({ percent }: { percent: number | null }) {
  const clamped =
    percent === null
      ? null
      : Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <div
      role="status"
      aria-live="polite"
      className="space-y-1 rounded-[10px] bg-[var(--color-viewer-scrim)] px-2.5 py-2 text-[color:var(--color-viewer-ink)]"
    >
      <p className="text-[11px] leading-4 text-[color:var(--color-viewer-soft)]">
        {clamped === null ? "Uploading media…" : `Uploading ${clamped}%`}
      </p>
      <MediaProgressBar
        percent={clamped}
        label="Upload progress"
        tone="onMedia"
      />
    </div>
  );
}

function PlaceholderCard({
  kind,
  title,
  subtitle,
  box,
}: {
  kind: MediaKind;
  title: string;
  subtitle: string;
  box: MediaBox;
}) {
  const Icon = kindIconFor(kind);
  return (
    <div
      data-placeholder-card="true"
      role="status"
      aria-live="polite"
      aria-busy="true"
      className={`flex w-full min-w-0 items-center gap-2.5 overflow-hidden p-2 ${BUBBLE_CARD}`}
      style={{
        width: box.width,
        maxWidth: "100%",
        aspectRatio: `${box.width} / ${box.height}`,
        minHeight: 64,
      }}
    >
      <span
        className={`grid h-9 w-9 shrink-0 place-items-center rounded-[8px] ${BUBBLE_SURFACE}`}
      >
        <Icon className="h-5 w-5 shrink-0 animate-pulse opacity-70 motion-reduce:animate-none" />
      </span>
      <div className="min-w-0 flex-1">
        <p
          className="truncate text-[15px] leading-5 text-current"
          title={title}
        >
          {title}
        </p>
        <p
          className={`line-clamp-2 break-words text-[11px] leading-4 ${BUBBLE_MUTED}`}
        >
          {subtitle}
        </p>
      </div>
    </div>
  );
}

function MediaTileState({
  children,
  onClick,
  disabled = false,
  label,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  label?: string;
}) {
  const className = `grid aspect-square w-full place-items-center gap-1 overflow-hidden rounded-[10px] p-2 text-center ${BUBBLE_SURFACE}`;
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        className={`${className} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:currentColor] disabled:opacity-50`}
      >
        {children}
      </button>
    );
  }
  return <div className={className}>{children}</div>;
}

export function MediaView({
  message,
  senderLabel,
  onUpdated,
  presentation = "bubble",
  hideCaption = false,
}: MediaViewProps) {
  const { t } = useI18n();
  const media = message.media;
  const isViewOnce = Boolean(message.view_once || media?.view_once);
  const viewed = Boolean(message.viewed_at || media?.viewed_at);
  const archivedCopy = message.deleted && Boolean(media);
  const placeholderMedia = isPlaceholderMedia(media);
  const [status, setStatus] = useState<MediaStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [confirmReveal, setConfirmReveal] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [slow, setSlow] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [activeViewerKey, setActiveViewerKey] = useState<string | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  /** Media id whose bytes are already loaded into `url`. */
  const loadedMediaIdRef = useRef<string | null>(null);
  /** Repeats what failed: a load, the one opening, revealing or a download. */
  const retryRef = useRef<(() => void) | null>(null);
  const aliveRef = useRef(true);
  const mediaIdRef = useRef<string | null>(null);
  mediaIdRef.current = media?.id ?? null;
  const preferences = usePreferences();
  const keepViewOnce = preferences["archive.keep_view_once"] !== false;
  const viewOnceState = media
    ? mediaViewOnceState({
        viewOnce: isViewOnce,
        viewed,
        opened,
        revealed: Boolean(revealed || message.revealed_at || media.revealed_at),
        archivedCopy,
        keepViewOnce,
        thumbnailAvailable: previewThumbnailAvailable(media, isViewOnce),
      })
    : null;
  const consumed = Boolean(viewOnceState?.consumed);
  const waitingToOpen = Boolean(viewOnceState?.waitingToOpen);
  const revealArchived = Boolean(viewOnceState?.revealArchived);
  const exportable = Boolean(viewOnceState?.exportable);
  const stillCurrent = (mediaId: string) =>
    aliveRef.current && mediaIdRef.current === mediaId;

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const uploadProgressMap = useSyncExternalStore(
    outboxUploads.subscribe,
    outboxUploads.progress,
    outboxUploads.progress,
  );
  const uploadPercent = message.client_id
    ? uploadProgressMap.get(message.client_id) ?? null
    : null;
  const uploadPending = uploadPercent !== null;

  const queueItems = useViewerQueue();
  const ownKey =
    media && !placeholderMedia ? viewerKeyForMessage(message) : null;
  const ownItem = useMemo<ViewerMediaItem | null>(() => {
    if (!media || !ownKey || placeholderMedia) return null;
    if (
      media.kind !== "image" &&
      media.kind !== "video" &&
      media.kind !== "sticker"
    ) {
      return null;
    }
    // Neither an unopened view-once (no bytes before the tap) nor a consumed
    // one (the server deleted it) may enter the swipe/zoom/viewer queue.
    if (waitingToOpen || consumed) return null;
    return {
      key: ownKey,
      messageId: message.id,
      mediaId: media.id,
      message,
      senderLabel,
      kind: media.kind,
      reveal: revealArchived,
      exportable,
    };
  }, [
    consumed,
    exportable,
    media,
    message,
    ownKey,
    placeholderMedia,
    revealArchived,
    senderLabel,
    waitingToOpen,
  ]);

  const viewerItems = useMemo<readonly ViewerMediaItem[]>(() => {
    if (!ownKey || !ownItem) return queueItems;
    if (queueItems.some((item) => item.key === ownKey)) return queueItems;
    const time = (item: ViewerMediaItem) => {
      const value = new Date(item.message.timestamp).getTime();
      return Number.isNaN(value) ? 0 : value;
    };
    return [...queueItems, ownItem].sort((left, right) => time(left) - time(right));
  }, [ownItem, ownKey, queueItems]);

  // A file that is only on Google Drive takes a while the first time.
  const waiting = status === "loading" || busy;
  useEffect(() => {
    setSlow(false);
    if (!waiting) return;
    const timer = window.setTimeout(() => setSlow(true), SLOW_FILE_MS);
    return () => window.clearTimeout(timer);
  }, [waiting]);

  // The preview always stays on the server. It fills the wait for a file that
  // comes from Drive, and the place of one that does not come at all.
  const previewId =
    media?.thumbnail_available &&
    !placeholderMedia &&
    !isViewOnce &&
    media.kind !== "document" &&
    media.kind !== "audio" &&
    (slow || status === "error")
      ? media.id
      : null;
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    if (!previewId) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    api
      .mediaBlob(previewId, { thumbnail: true, reveal: revealArchived })
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setPreview(objectUrl);
      })
      .catch(() => {
        // The text says what is wrong with or without a preview.
      });
    return () => {
      cancelled = true;
      setPreview(null);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [revealArchived, previewId]);

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    };
  }, []);

  // A recycled row can point at another media id; drop the old bytes first.
  useEffect(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    loadedMediaIdRef.current = null;
    setUrl(null);
    setStatus("idle");
    setError(null);
    setOpened(false);
    setRevealed(false);
    setConfirmReveal(false);
    setBusy(false);
    setViewerOpen(false);
    setActiveViewerKey(null);
    retryRef.current = null;
  }, [media?.id]);

  // A consumed view-once has nothing left to show: drop any blob URL and keep
  // the lightbox closed instead of leaving stale bytes around.
  useEffect(() => {
    if (!consumed) return;
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    loadedMediaIdRef.current = null;
    setUrl(null);
    setViewerOpen(false);
    setActiveViewerKey(null);
  }, [consumed, media?.id]);

  useEffect(() => {
    if (!ownItem || !media) return;
    return registerViewerItem(ownItem);
  }, [media, ownItem]);

  useEffect(() => {
    if (
      viewerOpen &&
      (status === "error" || status === "gone" || status === "locked")
    ) {
      setViewerOpen(false);
    }
  }, [status, viewerOpen]);

  function setBlob(blob: Blob) {
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    const next = URL.createObjectURL(blob);
    objectUrlRef.current = next;
    loadedMediaIdRef.current = media?.id ?? null;
    setUrl(next);
    setStatus("ready");
  }

  function handleFailure(cause: unknown, retry: () => void) {
    retryRef.current = retry;
    if (isGone(cause)) {
      setStatus("gone");
      return;
    }
    if (isLocked(cause)) {
      setStatus("locked");
      return;
    }
    setStatus("error");
    const known = mediaErrorKey(apiErrorCode(cause));
    if (known) {
      setError(t(known));
      return;
    }
    // Never surface raw API/runtime errors in the bubble.
    setError(t(mediaErrorCopyKey(media?.kind)));
  }

  // Auto-load ordinary media. Unopened view-once waits for the explicit open;
  // an opened kept/revealed view-once may load its archived copy, while a
  // consumed one stays a placeholder forever.
  useEffect(() => {
    if (!media || placeholderMedia || media.kind === "document") return;
    if (waitingToOpen || consumed) return;
    if (loadedMediaIdRef.current === media.id) return;
    let cancelled = false;
    setStatus("loading");
    setError(null);
    api
      .mediaBlob(media.id, { reveal: revealArchived })
      .then((blob) => {
        if (cancelled) return;
        setBlob(blob);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          handleFailure(cause, () => setAttempt((value) => value + 1));
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    media?.id,
    media?.kind,
    isViewOnce,
    viewed,
    opened,
    keepViewOnce,
    consumed,
    waitingToOpen,
    revealArchived,
    attempt,
    placeholderMedia,
  ]);

  async function openOnce() {
    if (!media || busy) return;
    const mediaId = media.id;
    setBusy(true);
    setError(null);
    setStatus("loading");
    try {
      // `open=1` is the commit: the server serves the bytes once and records
      // the view itself, so marking it locally first would make this 410.
      const blob = await api.mediaBlob(mediaId, { open: true });
      if (!stillCurrent(mediaId)) return;
      setBlob(blob);
      setOpened(true);
      try {
        await api.markViewed(message.id);
        if (!stillCurrent(mediaId)) return;
        onUpdated({ ...message, viewed_at: new Date().toISOString() });
      } catch {
        // The bytes are already consumed locally; a receipt failure must not
        // hide the opened media or invite a second `open=1` request.
      }
    } catch (cause) {
      if (stillCurrent(mediaId)) {
        handleFailure(cause, () => void openOnce());
      }
    } finally {
      if (stillCurrent(mediaId)) setBusy(false);
    }
  }

  async function reveal() {
    if (!media || busy) return;
    const mediaId = media.id;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.revealMessage(message.id);
      if (!stillCurrent(mediaId)) return;
      onUpdated(updated);
      setRevealed(true);
      const refreshed = updated.media ?? media;
      const blob = await api.mediaBlob(refreshed.id, { reveal: true });
      if (!stillCurrent(mediaId)) return;
      setBlob(blob);
      setOpened(true);
      setConfirmReveal(false);
    } catch (cause) {
      if (stillCurrent(mediaId)) {
        handleFailure(cause, () => void reveal());
      }
    } finally {
      if (stillCurrent(mediaId)) setBusy(false);
    }
  }

  async function downloadDocument() {
    if (!media || busy) return;
    const mediaId = media.id;
    setBusy(true);
    setError(null);
    setStatus("idle");
    try {
      const blob = await api.mediaBlob(mediaId, {
        reveal: revealArchived,
      });
      if (!stillCurrent(mediaId)) return;
      triggerDownload(blob, downloadFileName(media));
    } catch (cause) {
      if (stillCurrent(mediaId)) {
        handleFailure(cause, () => void downloadDocument());
      }
    } finally {
      if (stillCurrent(mediaId)) setBusy(false);
    }
  }

  if (!media) return null;

  const kindLabel = mediaKindLabel(media.kind);
  const dimensions =
    media.width && media.height ? `${media.width} × ${media.height}` : null;
  const description = media.file_name
    ? `${media.kind === "image" ? "Photo" : "Media"} from ${senderLabel}: ${media.file_name}`
    : `${media.kind === "image" ? "Photo" : "Media"} from ${senderLabel}`;
  const placeholderBox = placeholderCardBox(
    MEDIA_MAX_WIDTH,
    media.width && media.height ? media.width / media.height : Number.NaN,
  );
  const mediaRatio = mediaAspectRatio(media, 4 / 3);
  const mediaBox = fitMediaBox(MEDIA_MAX_WIDTH, mediaRatio, 4 / 3);
  const stickerRatio = mediaAspectRatio(media, 1, 0.3, 4);
  const stickerMax = 148;
  const stickerBox: MediaBox = {
    width:
      stickerRatio >= 1
        ? stickerMax
        : Math.max(48, Math.round(stickerMax * stickerRatio)),
    height:
      stickerRatio <= 1
        ? stickerMax
        : Math.max(48, Math.round(stickerMax / stickerRatio)),
    ratio: stickerRatio,
  };
  const displayBox = media.kind === "sticker" ? stickerBox : mediaBox;
  const isTile = presentation === "tile";
  const showCaption = !hideCaption && !isTile;
  const Icon = kindIconFor(media.kind);

  function openViewer() {
    if (status !== "ready" || !ownKey || !ownItem) return;
    setActiveViewerKey(ownKey);
    setViewerOpen(true);
  }

  const lightbox =
    viewerOpen && activeViewerKey && ownKey && url ? (
      <MediaLightbox
        items={viewerItems}
        activeKey={activeViewerKey}
        ownKey={ownKey}
        ownUrl={url}
        onActiveKeyChange={setActiveViewerKey}
        onClose={() => setViewerOpen(false)}
      />
    ) : null;

  if (placeholderMedia) {
    if (isTile) {
      return (
        <div
          role="status"
          aria-label={t("media.notificationPlaceholder")}
          aria-busy="true"
          className={`grid aspect-square w-full place-items-center rounded-[10px] ${BUBBLE_SURFACE}`}
        >
          <Icon className="h-6 w-6 shrink-0 animate-pulse opacity-70 motion-reduce:animate-none" />
        </div>
      );
    }
    return (
      <PlaceholderCard
        kind={media.kind}
        title={kindLabel}
        subtitle={t("media.notificationPlaceholder")}
        box={placeholderBox}
      />
    );
  }

  if (consumed) {
    if (isTile) {
      return (
        <MediaTileState>
          <EyeIcon className="h-6 w-6 opacity-75" />
          <span className={`line-clamp-2 text-[11px] leading-4 ${BUBBLE_MUTED}`}>
            {t("media.alreadyViewed")}
          </span>
        </MediaTileState>
      );
    }
    return (
      <div
        className={`w-full max-w-[280px] space-y-1.5 p-2.5 text-[13px] leading-5 ${BUBBLE_CARD}`}
      >
        <p className="flex items-center gap-2 text-current">
          <EyeIcon className="h-4 w-4 shrink-0" />
          {t("media.alreadyViewed")}
        </p>
        <p className={`text-[11px] leading-4 ${BUBBLE_MUTED}`}>
          {t("media.notKept")}
        </p>
      </div>
    );
  }

  if (status === "gone") {
    if (isTile) {
      return (
        <MediaTileState>
          <AlertIcon className="h-6 w-6 opacity-75" />
          <span className={`line-clamp-2 text-[11px] leading-4 ${BUBBLE_MUTED}`}>
            {isViewOnce ? "Unavailable" : "No longer available"}
          </span>
        </MediaTileState>
      );
    }
    if (!isViewOnce) {
      return (
        <div
          className={`w-full max-w-[260px] min-h-16 space-y-1 p-2.5 text-[13px] leading-5 ${BUBBLE_CARD}`}
        >
          <p className="text-current">This media is no longer available.</p>
          <p className={`text-[11px] leading-4 ${BUBBLE_MUTED}`}>
            The server returned 410 Gone. The message remains in the history, but
            the file cannot be downloaded.
          </p>
        </div>
      );
    }
    if (!keepViewOnce) {
      return (
        <div
          className={`w-full max-w-[280px] min-h-16 space-y-1.5 p-2.5 text-[13px] leading-5 ${BUBBLE_CARD}`}
        >
          <p className="flex items-center gap-2 text-current">
            <EyeIcon className="h-4 w-4 shrink-0" />
            {t("media.alreadyViewed")}
          </p>
          <p className={`text-[11px] leading-4 ${BUBBLE_MUTED}`}>
            {t("media.notKept")}
          </p>
        </div>
      );
    }
    return (
      <div
        className={`w-full max-w-[280px] min-h-16 space-y-2 p-2.5 text-[13px] leading-5 ${BUBBLE_CARD}`}
      >
        <p className="text-current">
          {t("err.viewOnceOpened")}
        </p>
        <p className={`text-[11px] leading-4 ${BUBBLE_MUTED}`}>
          It is archived on the server. Reveal it to keep it in this history.
        </p>
        {!(revealed || archivedCopy || message.revealed_at || media?.revealed_at) ? (
          <BubbleButton
            className="mt-1"
            onClick={() => setConfirmReveal(true)}
            disabled={busy}
          >
            {t("message.revealArchivedCopy")}
          </BubbleButton>
        ) : null}
        {confirmReveal ? (
          <RevealConfirm
            busy={busy}
            onCancel={() => setConfirmReveal(false)}
            onConfirm={reveal}
          />
        ) : null}
      </div>
    );
  }

  if (status === "locked") {
    if (isTile) {
      return (
        <MediaTileState
          onClick={() => retryRef.current?.()}
          disabled={busy}
          label="Retry locked media"
        >
          <AlertIcon className="h-6 w-6 opacity-75" />
          <span className={`line-clamp-2 text-[11px] leading-4 ${BUBBLE_MUTED}`}>
            Locked
          </span>
        </MediaTileState>
      );
    }
    return (
      <MediaProblem
        text={t("settings.backupDrive.offload.file.locked")}
        busy={busy}
        onRetry={() => retryRef.current?.()}
      />
    );
  }

  if (waitingToOpen) {
    if (isTile) {
      return (
        <MediaTileState
          onClick={openOnce}
          disabled={busy}
          label="Open view-once media"
        >
          <EyeIcon className="h-6 w-6 opacity-75" />
          <span className={`line-clamp-2 text-[11px] leading-4 ${BUBBLE_MUTED}`}>
            {busy ? "Opening…" : "View once"}
          </span>
        </MediaTileState>
      );
    }
    return (
      <div
        className={`w-full max-w-[280px] space-y-2 p-3 text-[13px] leading-5 ${BUBBLE_CARD}`}
      >
        <p className="flex items-center gap-2 text-[13px] font-medium leading-5">
          <EyeIcon className="h-4 w-4 shrink-0" />
          View once · {media.kind}
        </p>
        <p className={`text-[11px] leading-4 ${BUBBLE_MUTED}`}>
          Opening records the view. The media is then served once; after that it
          becomes an archived copy you can reveal.
        </p>
        {busy ? (
          <MediaProgressBar percent={null} label="Opening media" />
        ) : null}
        <BubbleButton onClick={openOnce} disabled={busy}>
          {busy ? "Opening…" : "Open once"}
        </BubbleButton>
      </div>
    );
  }

  if (
    media.kind !== "document" &&
    (status === "loading" || (status === "idle" && !url))
  ) {
    if (media.kind === "audio") {
      if (isTile) {
        return (
          <div
            className={`relative grid aspect-square w-full place-items-center overflow-hidden rounded-[10px] ${BUBBLE_SURFACE}`}
            aria-label="Loading audio"
            aria-busy="true"
          >
            <MicIcon className="h-6 w-6 shrink-0 animate-pulse opacity-60 motion-reduce:animate-none" />
          </div>
        );
      }
      return (
        <div className="w-full max-w-[280px] space-y-2 rounded-[12px] p-2">
          <div className={`flex items-center gap-2 rounded-[12px] p-2 ${BUBBLE_SURFACE}`}>
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-signal text-accent-ink">
              <MicIcon className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className={`text-[11px] leading-4 ${BUBBLE_MUTED}`}>
                Loading voice message…
              </p>
              <MediaProgressBar percent={null} label="Loading voice message" />
            </div>
          </div>
          {slow ? <SlowFileNote /> : null}
        </div>
      );
    }
    const loadingBox = isTile
      ? { width: 160, height: 160, ratio: 1 }
      : displayBox;
    if (isTile) {
      return (
        <div
          className={`relative grid aspect-square w-full place-items-center overflow-hidden rounded-[10px] ${BUBBLE_SURFACE}`}
          aria-label={`Loading ${media.kind}`}
          aria-busy="true"
        >
          <Icon className="h-6 w-6 shrink-0 animate-pulse opacity-60 motion-reduce:animate-none" />
        </div>
      );
    }
    return (
      <div
        role="status"
        className={`relative grid place-items-center overflow-hidden rounded-[12px] ${BUBBLE_SURFACE}`}
        style={{
          width: loadingBox.width,
          maxWidth: "100%",
          aspectRatio: `${loadingBox.width} / ${loadingBox.height}`,
        }}
        aria-label={`Loading ${media.kind}`}
        aria-busy="true"
      >
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={preview}
            alt={description}
            className="absolute inset-0 h-full w-full object-contain opacity-60"
          />
        ) : (
          <Icon className="h-7 w-7 shrink-0 animate-pulse opacity-60 motion-reduce:animate-none" />
        )}
        <div className="absolute inset-x-0 bottom-0 space-y-1.5 bg-[var(--color-viewer-scrim)] px-2.5 py-2">
          <MediaProgressBar
            percent={null}
            label={`Loading ${kindLabel.toLowerCase()}`}
            tone="onMedia"
          />
          {slow ? <SlowFileNote onMedia /> : null}
        </div>
      </div>
    );
  }

  if (status === "error") {
    if (isTile) {
      return (
        <MediaTileState
          onClick={() => retryRef.current?.()}
          disabled={busy}
          label="Retry loading media"
        >
          <AlertIcon className="h-6 w-6 opacity-75" />
          <span className={`line-clamp-2 text-[11px] leading-4 ${BUBBLE_MUTED}`}>
            Tap to retry
          </span>
        </MediaTileState>
      );
    }
    return (
      <MediaProblem
        text={error ?? t(mediaErrorCopyKey(media.kind))}
        preview={preview ? { url: preview, alt: description } : null}
        busy={busy}
        onRetry={() => retryRef.current?.()}
      />
    );
  }

  if (media.kind === "document") {
    const fileCard = mediaFileCardCopy(media, kindLabel);
    if (isTile) {
      return (
        <div
          className={`relative grid aspect-square w-full place-items-center overflow-hidden rounded-[10px] ${BUBBLE_SURFACE}`}
        >
          <FileIcon className="h-6 w-6 shrink-0 opacity-75" />
          {uploadPending ? (
            <div className="absolute inset-x-2 bottom-2">
              <MediaProgressBar percent={uploadPercent} label="Upload progress" />
            </div>
          ) : null}
        </div>
      );
    }
    return (
      <div className="w-full max-w-[260px] space-y-1">
        <div
          className={`flex min-h-14 min-w-0 items-center gap-2.5 overflow-hidden p-2 ${BUBBLE_CARD}`}
        >
          <span
            className={`grid h-9 w-9 shrink-0 place-items-center rounded-[8px] ${BUBBLE_SURFACE}`}
          >
            <FileIcon className="h-5 w-5 shrink-0" />
          </span>
          <div className="min-w-0 flex-1">
            <p
              className="truncate text-[15px] leading-5 text-current"
              title={media.file_name ?? undefined}
            >
              {fileCard.title}
            </p>
            {fileCard.subtitle ? (
              <p
                className={`line-clamp-2 break-words text-[11px] leading-4 ${BUBBLE_MUTED}`}
              >
                {fileCard.subtitle}
              </p>
            ) : null}
          </div>
          {url ? (
            <a
              href={url}
              download={downloadFileName(media)}
              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-[10px] border border-[color-mix(in_srgb,currentColor_28%,transparent)] px-2.5 text-[11px] font-medium text-current hover:bg-[color-mix(in_srgb,currentColor_10%,transparent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:currentColor]"
              aria-label={`Download ${fileCard.title}`}
            >
              <DownloadIcon className="h-4 w-4 shrink-0" />
              Download
            </a>
          ) : (
            <BubbleButton
              className="shrink-0"
              onClick={downloadDocument}
              disabled={busy}
              aria-label={`Download ${fileCard.title}`}
            >
              <DownloadIcon className="h-4 w-4 shrink-0" />
              {busy ? "Opening…" : "Download"}
            </BubbleButton>
          )}
        </div>
        {busy ? (
          <MediaProgressBar
            percent={null}
            label={`Downloading ${kindLabel.toLowerCase()}`}
          />
        ) : null}
        {busy && slow ? <SlowFileNote /> : null}
        {uploadPending ? <MediaUploadProgress percent={uploadPercent} /> : null}
      </div>
    );
  }

  if (!url) {
    if (isTile) {
      return (
        <MediaTileState>
          <AlertIcon className="h-6 w-6 opacity-75" />
          <span className={`line-clamp-2 text-[11px] leading-4 ${BUBBLE_MUTED}`}>
            Not available
          </span>
        </MediaTileState>
      );
    }
    return (
      <div
        className={`w-full max-w-[260px] min-h-16 p-2.5 text-[13px] leading-5 ${BUBBLE_CARD}`}
      >
        Media is not available.
      </div>
    );
  }

  const uploadOverlay = uploadPending ? (
    <MediaUploadProgress percent={uploadPercent} />
  ) : null;

  switch (media.kind) {
    case "image": {
      const caption = media.file_name
        ? `${media.file_name}${dimensions ? ` · ${dimensions}` : ""}`
        : null;
      if (isTile) {
        return (
          <>
            <button
              type="button"
              onClick={openViewer}
              className="relative block aspect-square w-full overflow-hidden rounded-[10px] bg-[color-mix(in_srgb,currentColor_8%,transparent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:currentColor]"
              aria-label={`Open photo from ${senderLabel}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={url}
                alt={description}
                loading="lazy"
                decoding="async"
                draggable={false}
                className="h-full w-full object-cover"
              />
              {uploadPending ? (
                <span className="absolute inset-x-2 bottom-2 block">
                  <MediaProgressBar percent={uploadPercent} label="Upload progress" />
                </span>
              ) : null}
            </button>
            {lightbox}
          </>
        );
      }
      return (
        <>
          <figure className="m-0 max-w-full">
            <div
              className="relative overflow-hidden rounded-[12px] bg-[color-mix(in_srgb,currentColor_8%,transparent)]"
              style={{
                width: displayBox.width,
                maxWidth: "100%",
                aspectRatio: `${displayBox.width} / ${displayBox.height}`,
              }}
            >
              <button
                type="button"
                onClick={openViewer}
                className="group/media relative block h-full w-full overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:currentColor] focus-visible:ring-inset"
                aria-label={`Open photo from ${senderLabel}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={url}
                  alt={description}
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  className="block h-full w-full object-contain transition-opacity duration-200 hover:opacity-95 motion-reduce:transition-none"
                />
              </button>
              {uploadPending ? (
                <div className="pointer-events-none absolute inset-x-0 bottom-0 p-2">
                  {uploadOverlay}
                </div>
              ) : null}
            </div>
            {showCaption && caption ? (
              <figcaption
                className={`mt-1 line-clamp-2 break-words text-[11px] leading-4 ${BUBBLE_MUTED}`}
              >
                {caption}
              </figcaption>
            ) : null}
          </figure>
          {lightbox}
        </>
      );
    }
    case "sticker": {
      if (isTile) {
        return (
          <>
            <button
              type="button"
              onClick={openViewer}
              className="relative grid aspect-square w-full place-items-center overflow-hidden rounded-[10px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:currentColor]"
              aria-label={`Open sticker from ${senderLabel}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={url}
                alt={description}
                loading="lazy"
                decoding="async"
                draggable={false}
                className="h-full w-full object-contain"
              />
            </button>
            {lightbox}
          </>
        );
      }
      return (
        <>
          <button
            type="button"
            onClick={openViewer}
            className="relative block max-w-full overflow-hidden rounded-[10px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:currentColor]"
            style={{
              width: stickerBox.width,
              maxWidth: "100%",
              aspectRatio: `${stickerBox.width} / ${stickerBox.height}`,
            }}
            aria-label={`Open sticker from ${senderLabel}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={url}
              alt={description}
              loading="lazy"
              decoding="async"
              draggable={false}
              className="block h-full w-full object-contain"
            />
          </button>
          {lightbox}
        </>
      );
    }
    case "video": {
      const caption = `${media.file_name ?? "Video"}${
        media.duration_ms ? ` · ${formatDuration(media.duration_ms)}` : ""
      }`;
      if (isTile) {
        return (
          <>
            <button
              type="button"
              onClick={openViewer}
              className="relative block aspect-square w-full overflow-hidden rounded-[10px] bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:currentColor]"
              aria-label={`Open video from ${senderLabel}`}
            >
              <video
                src={url}
                muted
                playsInline
                preload="metadata"
                className="pointer-events-none h-full w-full object-cover"
                aria-label={description}
              />
              <span className="pointer-events-none absolute inset-0 grid place-items-center">
                <span className="grid h-11 w-11 place-items-center rounded-full bg-black/55 text-white">
                  <PlayIcon className="h-5 w-5" />
                </span>
              </span>
            </button>
            {lightbox}
          </>
        );
      }
      return (
        <>
          <div className="w-full max-w-full space-y-1" style={{ width: displayBox.width, maxWidth: "100%" }}>
            <div
              className="relative overflow-hidden rounded-[12px] bg-black"
              style={{ aspectRatio: `${displayBox.width} / ${displayBox.height}` }}
            >
              <video
                src={url}
                controls
                playsInline
                preload="metadata"
                className="block h-full w-full object-contain"
                aria-label={description}
              />
              <button
                type="button"
                onClick={openViewer}
                className="absolute right-2 top-2 grid h-11 w-11 place-items-center rounded-[12px] border border-white/20 bg-black/50 text-white hover:bg-black/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:currentColor]"
                aria-label="Open video in viewer"
              >
                <MaximizeIcon className="h-4 w-4" />
              </button>
              {uploadPending ? (
                <div className="pointer-events-none absolute left-2 top-2 max-w-[calc(100%-4rem)]">
                  {uploadOverlay}
                </div>
              ) : null}
            </div>
            {showCaption ? (
              <p
                className={`flex items-start gap-1.5 text-[11px] leading-4 ${BUBBLE_MUTED}`}
              >
                <PlayIcon className="mt-0.5 h-3 w-3 shrink-0" />
                <span className="line-clamp-2 min-w-0 break-words">
                  {caption}
                </span>
              </p>
            ) : null}
          </div>
          {lightbox}
        </>
      );
    }
    case "audio": {
      if (isTile) {
        return (
          <MediaTileState>
            <MicIcon className="h-6 w-6 opacity-75" />
            <span className={`line-clamp-2 text-[11px] leading-4 ${BUBBLE_MUTED}`}>
              Voice
            </span>
          </MediaTileState>
        );
      }
      const voiceTranscript = voiceTranscriptState(message);
      return (
        <VoicePlayer
          url={url}
          durationMs={media.duration_ms}
          fileName={media.file_name}
          description={description}
          transcript={voiceTranscript.text}
          transcriptStatus={voiceTranscript.status}
          serverMessageId={canTranscribeMessage(message) ? message.id : null}
          chatId={message.chat_id}
          senderLabel={senderLabel}
          onTranscriptChange={(update) => {
            onUpdated({
              ...message,
              media: {
                ...media,
                transcription: update.text,
                transcription_status: update.status,
              },
            });
          }}
          mediaId={media.id}
          waveform={media.waveform ?? null}
          uploadPending={uploadPending}
          uploadPercent={uploadPercent}
        />
      );
    }
    default:
      if (isTile) {
        return (
          <a
            href={url}
            download={downloadFileName(media)}
            className={`grid aspect-square w-full place-items-center overflow-hidden rounded-[10px] text-current ${BUBBLE_SURFACE}`}
            aria-label={`Download ${media.file_name ?? "media"}`}
          >
            <DownloadIcon className="h-6 w-6 opacity-75" />
          </a>
        );
      }
      return (
        <a
          href={url}
          download={downloadFileName(media)}
          className={`inline-flex min-h-11 items-center gap-2 px-3 text-[13px] underline decoration-[color-mix(in_srgb,currentColor_40%,transparent)] underline-offset-4 ${BUBBLE_CARD}`}
        >
          Download {media.file_name ?? "media"}
        </a>
      );
  }
}

function browserOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

function browserVisible(): boolean {
  return typeof document === "undefined" || document.visibilityState !== "hidden";
}

function transcriptErrorKey(kind: TranscriptErrorKind | null): TranslationKey {
  switch (kind) {
    case "offline":
      return "voice.transcribeOffline";
    case "locked":
      return "voice.transcribeLocked";
    case "auth":
      return "voice.transcribeAuth";
    case "not_audio":
      return "voice.transcribeNotAudio";
    case "busy":
      return "voice.transcribeBusy";
    case "timeout":
      return "voice.transcribeTimeout";
    case "unavailable":
      return "voice.transcribeUnavailable";
    default:
      return "voice.transcriptFailed";
  }
}

const TRANSCRIPT_ACTION_CLASS =
  "inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-[10px] px-2.5 text-[11px] font-medium leading-4 text-current transition-colors motion-reduce:transition-none hover:bg-[color-mix(in_srgb,currentColor_10%,transparent)] active:scale-[0.97] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:currentColor] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-paper)] disabled:cursor-not-allowed disabled:opacity-45 disabled:active:scale-100";

export interface VoiceTranscriptPanelProps {
  state: TranscriptUiState;
  canRequest: boolean;
  transcriptOpen: boolean;
  online: boolean;
  copyNotice: "copied" | "failed" | null;
  onToggleOpen: () => void;
  onTranscribe: () => void;
  onCopy: () => void;
  onShare: () => void;
}

export function VoiceTranscriptPanel({
  state,
  canRequest,
  transcriptOpen,
  online,
  copyNotice,
  onToggleOpen,
  onTranscribe,
  onCopy,
  onShare,
}: VoiceTranscriptPanelProps) {
  const { t } = useI18n();
  const panelId = useId();
  const sectionClass =
    "mt-1.5 border-t border-[color-mix(in_srgb,currentColor_16%,transparent)] pt-1.5";

  if (state.phase === "ready" && state.text) {
    return (
      <div className={sectionClass}>
        <div className="flex flex-wrap items-center gap-0.5">
          <button
            type="button"
            onClick={onToggleOpen}
            aria-expanded={transcriptOpen}
            aria-controls={panelId}
            className={`${TRANSCRIPT_ACTION_CLASS} underline decoration-current/30 underline-offset-4`}
          >
            {transcriptOpen
              ? t("voice.hideTranscript")
              : t("voice.showTranscript")}
          </button>
          {transcriptOpen ? (
            <>
              <button
                type="button"
                onClick={onCopy}
                aria-label={t("voice.copyTranscript")}
                className={TRANSCRIPT_ACTION_CLASS}
              >
                {t("voice.copyTranscript")}
              </button>
              <button
                type="button"
                onClick={onShare}
                aria-label={t("voice.shareTranscript")}
                className={TRANSCRIPT_ACTION_CLASS}
              >
                {t("voice.shareTranscript")}
              </button>
            </>
          ) : null}
        </div>
        {transcriptOpen ? (
          <div
            id={panelId}
            role="region"
            aria-label={t("voice.transcript")}
            aria-live="polite"
            aria-atomic="true"
            className="mt-1 space-y-1"
          >
            <p className={`text-[10px] leading-4 ${BUBBLE_MUTED}`}>
              {t("voice.machineGenerated")}
            </p>
            <p
              data-voice-transcript="true"
              className="whitespace-pre-wrap break-words text-[15px] leading-6 text-current selection:bg-[color-mix(in_srgb,currentColor_25%,transparent)]"
            >
              {state.text}
            </p>
            {copyNotice ? (
              <p
                role="status"
                aria-live="polite"
                className={`text-[11px] leading-4 ${
                  copyNotice === "failed" ? "bubble-danger" : BUBBLE_MUTED
                }`}
              >
                {copyNotice === "copied"
                  ? t("voice.copied")
                  : t("voice.copyFailed")}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  if (state.phase === "submitting" || state.phase === "polling") {
    return (
      <div
        role="status"
        aria-live="polite"
        className={`${sectionClass} flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] leading-4`}
      >
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none"
          />
          <span>{t("voice.transcribing")}</span>
        </span>
        {!online ? (
          <span className={BUBBLE_MUTED}>{t("voice.transcribeOffline")}</span>
        ) : null}
      </div>
    );
  }

  if (state.phase === "failed") {
    return (
      <div role="alert" className={sectionClass}>
        <p className="flex items-start gap-1.5 text-[11px] leading-4">
          <AlertIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{t(transcriptErrorKey(state.errorKind))}</span>
        </p>
        <div className="mt-1">
          <button
            type="button"
            onClick={onTranscribe}
            disabled={!online}
            title={online ? undefined : t("voice.transcribeOffline")}
            aria-label={
              online ? t("voice.retry") : t("voice.transcribeOffline")
            }
            className={TRANSCRIPT_ACTION_CLASS}
          >
            <RetryIcon className="h-3.5 w-3.5 shrink-0" />
            {t("voice.retry")}
          </button>
        </div>
      </div>
    );
  }

  if (state.phase === "unavailable") {
    return (
      <div
        role="status"
        aria-live="polite"
        className={`${sectionClass} flex items-start gap-1.5 text-[11px] leading-4`}
      >
        <AlertIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>{t(transcriptErrorKey(state.errorKind ?? "unavailable"))}</span>
      </div>
    );
  }

  if (!canRequest) return null;

  return (
    <div className={sectionClass}>
      <button
        type="button"
        onClick={onTranscribe}
        disabled={!online}
        title={online ? undefined : t("voice.transcribeOffline")}
        aria-label={online ? t("voice.transcribe") : t("voice.transcribeOffline")}
        className={TRANSCRIPT_ACTION_CLASS}
      >
        <MicIcon className="h-3.5 w-3.5 shrink-0" />
        {t("voice.transcribe")}
      </button>
      {!online ? (
        <p className={`mt-1 text-[11px] leading-4 ${BUBBLE_MUTED}`}>
          {t("voice.transcribeOffline")}
        </p>
      ) : null}
    </div>
  );
}

function VoicePlayer({
  url,
  durationMs,
  fileName,
  description,
  transcript,
  transcriptStatus,
  serverMessageId,
  chatId,
  senderLabel,
  onTranscriptChange,
  mediaId,
  waveform,
  uploadPending,
  uploadPercent,
}: {
  url: string;
  durationMs: number | null;
  fileName: string | null;
  description: string;
  transcript: string | null;
  transcriptStatus: TranscriptStatus;
  serverMessageId: string | null;
  chatId?: string | null;
  senderLabel?: string | null;
  onTranscriptChange: (update: {
    text: string | null;
    status: TranscriptStatus;
  }) => void;
  mediaId: string;
  waveform: number[] | null;
  uploadPending: boolean;
  uploadPercent: number | null;
}) {
  const { t } = useI18n();
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(
    durationMs && durationMs > 0 ? durationMs / 1000 : 0,
  );
  const [speed, setSpeed] = useState(1);
  const [transcriptState, dispatchTranscript] = useReducer(
    transcriptUiReducer,
    initialTranscriptUiState(transcriptStatus, transcript),
  );
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [copyNotice, setCopyNotice] = useState<"copied" | "failed" | null>(null);
  const [online, setOnline] = useState(browserOnline);
  const [visible, setVisible] = useState(browserVisible);
  const [playbackError, setPlaybackError] = useState(false);
  const onTranscriptChangeRef = useRef(onTranscriptChange);
  onTranscriptChangeRef.current = onTranscriptChange;
  const requestTokenRef = useRef(0);
  const pollAbortRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const identityRef = useRef(`${serverMessageId ?? ""}:${mediaId}`);
  const previousPhaseRef = useRef(transcriptState.phase);
  const transcriptStateRef = useRef(transcriptState);
  transcriptStateRef.current = transcriptState;

  const bars = useMemo(
    () => mediaWaveform({ id: mediaId, waveform }, 28),
    [mediaId, waveform],
  );
  const progress = duration > 0 ? Math.min(1, current / duration) : 0;
  const playedBars = Math.round(progress * bars.length);

  useEffect(() => {
    const update = () => setOnline(browserOnline());
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  useEffect(() => {
    const update = () => setVisible(browserVisible());
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  useEffect(() => {
    const identity = `${serverMessageId ?? ""}:${mediaId}`;
    if (identityRef.current === identity) return;
    identityRef.current = identity;
    requestTokenRef.current += 1;
    pollAbortRef.current?.abort();
    pollAbortRef.current = null;
    dispatchTranscript({ type: "reset", status: transcriptStatus, text: transcript });
    setTranscriptOpen(false);
    setCopyNotice(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaId, serverMessageId]);

  useEffect(() => {
    dispatchTranscript({ type: "sync", status: transcriptStatus, text: transcript });
  }, [transcript, transcriptStatus]);

  useEffect(() => {
    const previous = previousPhaseRef.current;
    previousPhaseRef.current = transcriptState.phase;
    if (
      transcriptState.phase === "ready" &&
      transcriptState.text &&
      (previous === "submitting" || previous === "polling")
    ) {
      setTranscriptOpen(true);
    }
  }, [transcriptState.phase, transcriptState.text]);

  useEffect(() => {
    if (transcriptState.phase !== "polling" || !serverMessageId) return;
    if (!online || !visible) return;
    const controller = new AbortController();
    pollAbortRef.current?.abort();
    pollAbortRef.current = controller;
    const token = requestTokenRef.current;
    void (async () => {
      try {
        const result = await pollTranscript({
          messageId: serverMessageId,
          getTranscript: (id, signal) => api.getTranscript(id, signal),
          signal: controller.signal,
          intervalMs: TRANSCRIPT_POLL_INTERVAL_MS,
          maxAttempts: TRANSCRIPT_MAX_POLLS,
          isVisible: browserVisible,
        });
        if (
          !result ||
          controller.signal.aborted ||
          token !== requestTokenRef.current
        ) {
          return;
        }
        dispatchTranscript({ type: "result", result, source: "poll" });
        onTranscriptChangeRef.current(transcriptResultUpdate(result));
      } catch (cause) {
        if (controller.signal.aborted || token !== requestTokenRef.current) return;
        dispatchTranscript({
          type: "error",
          error: cause,
          online: browserOnline(),
        });
      } finally {
        if (pollAbortRef.current === controller) pollAbortRef.current = null;
      }
    })();
    return () => {
      controller.abort();
      if (pollAbortRef.current === controller) pollAbortRef.current = null;
    };
  }, [transcriptState.phase, serverMessageId, online, visible]);

  useEffect(() => {
    return () => {
      requestTokenRef.current += 1;
      pollAbortRef.current?.abort();
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  function toggle() {
    const audio = audioRef.current;
    if (!audio) return;
    setPlaybackError(false);
    if (audio.paused) {
      void audio
        .play()
        .then(() => setPlaying(true))
        .catch(() => {
          setPlaying(false);
          setPlaybackError(true);
        });
    } else {
      audio.pause();
      setPlaying(false);
    }
  }

  function seek(value: number) {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(value)) return;
    const next = Math.max(0, Math.min(value, duration || value));
    audio.currentTime = next;
    setCurrent(next);
  }

  function cycleSpeed() {
    const next = speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1;
    setSpeed(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  }

  function showCopyNotice(next: "copied" | "failed" | null) {
    setCopyNotice(next);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    if (next) {
      copyTimerRef.current = window.setTimeout(() => {
        setCopyNotice(null);
        copyTimerRef.current = null;
      }, 2200);
    }
  }

  async function transcribe() {
    if (
      !serverMessageId ||
      !browserOnline() ||
      transcriptState.phase === "submitting" ||
      transcriptState.phase === "polling"
    ) {
      return;
    }
    const token = ++requestTokenRef.current;
    pollAbortRef.current?.abort();
    pollAbortRef.current = null;
    dispatchTranscript({ type: "start" });
    showCopyNotice(null);
    try {
      const result = await api.transcribeMessage(serverMessageId);
      if (token !== requestTokenRef.current) return;
      if (
        result.status === "pending" &&
        transcriptStateRef.current.phase === "ready" &&
        transcriptStateRef.current.text
      ) {
        return;
      }
      dispatchTranscript({ type: "result", result, source: "post" });
      onTranscriptChangeRef.current(transcriptResultUpdate(result));
    } catch (cause) {
      if (token !== requestTokenRef.current) return;
      dispatchTranscript({
        type: "error",
        error: cause,
        online: browserOnline(),
      });
    }
  }

  async function copyTranscript() {
    if (!transcriptState.text) return;
    const ok = await copyTranscriptText(transcriptState.text);
    showCopyNotice(ok ? "copied" : "failed");
  }

  async function shareTranscript() {
    if (!transcriptState.text) return;
    const result = await shareOrCopy(
      buildTranscriptSharePayload({
        text: transcriptState.text,
        title: t("voice.transcript"),
        senderLabel,
        chatId,
        messageId: serverMessageId,
      }),
    );
    if (result === "aborted") return;
    if (result === "copied") showCopyNotice("copied");
    else if (result === "failed") showCopyNotice("failed");
    else showCopyNotice(null);
  }

  return (
    <div className="w-full max-w-[280px] space-y-1">
      <div className={`rounded-[12px] p-2 ${BUBBLE_SURFACE}`}>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggle}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-signal text-accent-ink transition-transform active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:currentColor] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-paper)]"
            aria-label={playing ? t("voice.pause") : t("voice.play")}
          >
            {playing ? (
              <PauseIcon className="h-4 w-4" />
            ) : (
              <PlayIcon className="h-4 w-4 translate-x-[1px]" />
            )}
          </button>

          <div className="relative min-w-0 flex-1">
            <div className="flex h-7 items-center gap-[2px]" aria-hidden="true">
              {bars.map((height, index) => (
                <span
                  key={index}
                  className={`w-full rounded-full ${
                    index < playedBars
                      ? "bg-[color-mix(in_srgb,currentColor_85%,transparent)]"
                      : "bg-[color-mix(in_srgb,currentColor_30%,transparent)]"
                  }`}
                  style={{
                    height: `${Math.max(8, Math.round(height * 100))}%`,
                  }}
                />
              ))}
            </div>
            <input
              type="range"
              min={0}
              max={duration || 0}
              step={0.05}
              value={Math.min(current, duration || 0)}
              onChange={(event: ChangeEvent<HTMLInputElement>) =>
                seek(Number(event.target.value))
              }
              className="absolute inset-x-0 top-1/2 h-11 w-full -translate-y-1/2 cursor-pointer opacity-0 focus-visible:opacity-100 motion-reduce:transition-none"
              aria-label={t("voice.seek")}
            />
          </div>

          <span className="shrink-0 text-[11px] leading-4 tabular-nums media-bubble-muted">
            {formatClock(current)} / {formatClock(duration)}
          </span>
        </div>

        <div className="mt-1 flex items-center justify-between gap-1">
          <span className={`inline-flex min-w-0 items-center gap-1 text-[11px] leading-4 ${BUBBLE_MUTED}`}>
            <MicIcon className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{t("voice.voiceMessage")}</span>
          </span>
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={cycleSpeed}
              className="min-h-11 min-w-11 shrink-0 rounded-[10px] px-1.5 text-[11px] tabular-nums text-current hover:bg-[color-mix(in_srgb,currentColor_10%,transparent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:currentColor] motion-reduce:transition-none"
              aria-label={t("voice.speed", { speed })}
            >
              {speed}x
            </button>
            <a
              href={url}
              download={fileName ?? "voice-message"}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-[10px] text-current hover:bg-[color-mix(in_srgb,currentColor_10%,transparent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:currentColor] motion-reduce:transition-none"
              aria-label={t("voice.download")}
            >
              <DownloadIcon className="h-4 w-4" />
            </a>
          </div>
        </div>

        <audio
          ref={audioRef}
          src={url}
          preload="metadata"
          aria-label={description}
          onLoadedMetadata={(event) => {
            const value = event.currentTarget.duration;
            if (Number.isFinite(value) && value > 0) setDuration(value);
          }}
          onTimeUpdate={(event) => setCurrent(event.currentTarget.currentTime)}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false);
            setCurrent(0);
          }}
          onError={() => {
            setPlaying(false);
            setPlaybackError(true);
          }}
          className="sr-only"
        />

        <VoiceTranscriptPanel
          state={transcriptState}
          canRequest={Boolean(serverMessageId)}
          transcriptOpen={transcriptOpen}
          online={online}
          copyNotice={copyNotice}
          onToggleOpen={() => setTranscriptOpen((value) => !value)}
          onTranscribe={() => void transcribe()}
          onCopy={() => void copyTranscript()}
          onShare={() => void shareTranscript()}
        />
      </div>
      {uploadPending ? (
        <MediaUploadProgress percent={uploadPercent} />
      ) : null}
      {playbackError ? (
        <p role="alert" className="text-[11px] leading-4 bubble-danger">
          {t("voice.playFailed")}
        </p>
      ) : null}
    </div>
  );
}
function RevealConfirm({
  busy,
  onConfirm,
  onCancel,
}: {
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="mt-3 space-y-2 border-t border-[color-mix(in_srgb,currentColor_16%,transparent)] pt-3">
      <p className={`text-[11px] leading-4 ${BUBBLE_MUTED}`}>
        Reveal archived media? This was meant to be viewed once. Revealing keeps
        it in your history and is recorded by the server.
      </p>
      <div className="flex flex-wrap gap-2">
        <BubbleButton onClick={onConfirm} disabled={busy}>
          {busy ? "Revealing…" : "Reveal archived media"}
        </BubbleButton>
        <BubbleButton onClick={onCancel} disabled={busy}>
          Keep hidden
        </BubbleButton>
      </div>
    </div>
  );
}
