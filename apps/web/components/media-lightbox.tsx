"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { createPortal } from "react-dom";

import {
  downloadFileName,
  formatClock,
  mediaErrorCopyKey,
  mediaKindText,
  triggerDownload,
} from "@/components/media-helpers";
import { MediaZoomableImage, type MediaZoomHandle } from "@/components/media-zoom";
import type { ViewerMediaItem } from "@/components/media-viewer-queue";
import {
  INITIAL_VIDEO_AUDIO,
  prepareAutoplayAudio,
  recoverFromAutoplayRejection,
  toggleManualMute,
  unmuteOnUserGesture,
  type VideoAudioState,
} from "@/lib/media-playback";
import {
  AlertIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  DownloadIcon,
  PauseIcon,
  PlayIcon,
  RetryIcon,
} from "@/components/ui/icons";
import { ApiError, api, apiErrorCode } from "@/lib/api";
import { SLOW_FILE_MS, mediaErrorKey } from "@/lib/drive-offload";
import { formatFullTimestamp } from "@/lib/format";
import { useI18n, type TranslationKey } from "@/lib/i18n";

interface MediaLightboxProps {
  items: readonly ViewerMediaItem[];
  activeKey: string;
  ownKey: string | null;
  ownUrl: string | null;
  onActiveKeyChange: (key: string) => void;
  onClose: () => void;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const CHROME_VISIBLE_MS = 4000;
const NOTICE_VISIBLE_MS = 3200;

function ShareIcon({ className = "h-4 w-4" }: { className?: string }) {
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
      <path d="M12 15V4M8 8l4-4 4 4" />
      <path d="M5 13v5.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V13" />
    </svg>
  );
}

function VolumeIcon({ className = "h-4 w-4" }: { className?: string }) {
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
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
      <path d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11" />
    </svg>
  );
}

function MuteIcon({ className = "h-4 w-4" }: { className?: string }) {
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
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
      <path d="m16 9.5 5 5M21 9.5l-5 5" />
    </svg>
  );
}

function ZoomInIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="m15 15 4.5 4.5M10.5 8v5M8 10.5h5" />
    </svg>
  );
}

function ZoomOutIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="m15 15 4.5 4.5M8 10.5h5" />
    </svg>
  );
}

const ghostButtonClass =
  "inline-grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-white/20 bg-black/45 text-white transition-colors motion-reduce:transition-none hover:bg-white/15 active:scale-[0.97] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--color-viewer-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-black disabled:cursor-not-allowed disabled:opacity-45";

function errorTextFor(
  cause: unknown,
  kind: string,
  t: (key: TranslationKey) => string,
): string {
  const key = mediaErrorKey(apiErrorCode(cause));
  if (key) {
    const text = t(key);
    if (text) return text;
  }
  if (cause instanceof ApiError && cause.kind === "locked") {
    return t("err.vaultLocked");
  }
  return t(mediaErrorCopyKey(kind));
}

function isAudioControlTarget(target: EventTarget | null): boolean {
  if (typeof Element === "undefined") return false;
  return (
    target instanceof Element &&
    Boolean(
      target.closest(
        "[data-media-mute-control], [data-media-unmute-badge]",
      ),
    )
  );
}

function LightboxVideo({
  src,
  label,
  chromeVisible,
  onToggleChrome,
  onPlayingChange,
}: {
  src: string;
  label: string;
  chromeVisible: boolean;
  onToggleChrome: () => void;
  onPlayingChange: (playing: boolean) => void;
}) {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [audio, setAudio] = useState<VideoAudioState>(INITIAL_VIDEO_AUDIO);
  const audioRef = useRef<VideoAudioState>(INITIAL_VIDEO_AUDIO);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const autoPlayedRef = useRef(false);

  const applyAudioState = useCallback((next: VideoAudioState) => {
    audioRef.current = next;
    setAudio(next);
    const video = videoRef.current;
    if (video) video.muted = next.muted;
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.muted = false;
    }
    setPlaying(false);
    audioRef.current = INITIAL_VIDEO_AUDIO;
    setAudio(INITIAL_VIDEO_AUDIO);
    setCurrent(0);
    setDuration(0);
    setReady(false);
    setFailed(false);
    autoPlayedRef.current = false;
  }, [attempt, src]);

  useEffect(() => {
    onPlayingChange(playing);
  }, [onPlayingChange, playing]);

  useEffect(
    () => () => {
      videoRef.current?.pause();
    },
    [],
  );

  // A blocked unmuted autoplay falls back to muted playback; the first
  // tap/click/keypress anywhere outside the audio buttons unmutes once.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isAudioControlTarget(event.target)) return;
      const next = unmuteOnUserGesture(audioRef.current);
      if (next !== audioRef.current) applyAudioState(next);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [applyAudioState]);

  function unmuteFromGesture() {
    const next = unmuteOnUserGesture(audioRef.current);
    if (next === audioRef.current) return;
    applyAudioState(next);
  }

  function unmuteFromBadge() {
    const video = videoRef.current;
    const next = unmuteOnUserGesture(audioRef.current);
    if (next === audioRef.current) return;
    applyAudioState(next);
    if (video && video.paused && !failed) {
      void video.play().catch(() => setPlaying(false));
    }
  }

  function startAutoplay(video: HTMLVideoElement) {
    const start = prepareAutoplayAudio(audioRef.current);
    applyAudioState(start);
    video.muted = start.muted;
    let attemptPlay: Promise<void>;
    try {
      attemptPlay = video.play();
    } catch {
      setPlaying(false);
      return;
    }
    void attemptPlay.catch((cause: unknown) => {
      if (videoRef.current !== video) return;
      const recovery = recoverFromAutoplayRejection(audioRef.current, cause);
      if (!recovery.fallbackToMuted) {
        setPlaying(false);
        return;
      }
      applyAudioState(recovery.state);
      video.muted = true;
      try {
        void video.play().catch(() => setPlaying(false));
      } catch {
        setPlaying(false);
      }
    });
  }

  const togglePlayback = useCallback(() => {
    const video = videoRef.current;
    if (!video || failed) return;
    if (video.paused) {
      void video.play().catch(() => setPlaying(false));
    } else {
      pauseVideo(video);
    }
  }, [failed]);

  function pauseVideo(video: HTMLVideoElement) {
    video.pause();
    setPlaying(false);
  }

  function toggleMute() {
    const video = videoRef.current;
    if (!video) return;
    applyAudioState(toggleManualMute(audioRef.current));
  }

  function seek(seconds: number) {
    const video = videoRef.current;
    if (!video || !Number.isFinite(seconds)) return;
    const next = Math.min(Math.max(0, seconds), duration || seconds);
    video.currentTime = next;
    setCurrent(next);
  }

  return (
    <div
      className="relative flex h-full w-full items-center justify-center bg-black text-[color:var(--color-viewer-ink)]"
      onPointerDownCapture={(event) => {
        if (!isAudioControlTarget(event.target)) unmuteFromGesture();
      }}
      onClickCapture={(event) => {
        if (!isAudioControlTarget(event.target)) unmuteFromGesture();
      }}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onToggleChrome();
      }}
    >
      <video
        key={`${src}:${attempt}`}
        ref={videoRef}
        src={src}
        playsInline
        preload="metadata"
        className="absolute inset-0 h-full w-full object-contain"
        aria-label={label}
        onClick={(event) => {
          event.stopPropagation();
          onToggleChrome();
        }}
        onLoadedMetadata={(event) => {
          const video = event.currentTarget;
          const value = video.duration;
          if (Number.isFinite(value) && value > 0) {
            setDuration(value);
            video.loop = value <= 8;
          }
        }}
        onLoadedData={() => {
          setReady(true);
          const video = videoRef.current;
          if (!video || autoPlayedRef.current) return;
          autoPlayedRef.current = true;
          startAutoplay(video);
        }}
        onCanPlay={() => setReady(true)}
        onTimeUpdate={(event) => setCurrent(event.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrent(0);
        }}
        onError={() => {
          setFailed(true);
          setReady(false);
          setPlaying(false);
        }}
      />

      {!failed && !ready ? (
        <div
          role="status"
          aria-label={t("media.loadingVideo")}
          className="pointer-events-none absolute inset-0 flex items-center justify-center"
        >
          <div className="h-1 w-40 max-w-[60%] overflow-hidden rounded-full bg-white/20">
            <div className="h-full w-1/2 animate-pulse rounded-full bg-white motion-reduce:animate-none" />
          </div>
        </div>
      ) : null}

      {!failed && audio.needsTapToUnmute ? (
        <button
          type="button"
          data-media-unmute-badge="true"
          onClick={(event) => {
            event.stopPropagation();
            unmuteFromBadge();
          }}
          className="absolute left-1/2 top-4 z-20 inline-flex min-h-11 max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-2 rounded-full border border-white/25 bg-black/70 px-3.5 text-[13px] font-medium leading-5 text-white shadow-[var(--shadow-card)] backdrop-blur-sm transition-colors motion-reduce:transition-none hover:bg-black/85 active:scale-[0.97] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--color-viewer-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-black"
        >
          <MuteIcon className="h-4 w-4 shrink-0" />
          <span className="truncate">{t("media.tapToUnmute")}</span>
        </button>
      ) : null}

      {failed ? (
        <div className="relative flex max-w-[18rem] flex-col items-center gap-3 px-4 text-center text-white">
          <AlertIcon className="h-6 w-6" />
          <p className="text-[13px] leading-5 text-white/80">
            {t("media.videoLoadFailed")}
          </p>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              setFailed(false);
              setAttempt((value) => value + 1);
            }}
            className={ghostButtonClass}
            aria-label={t("common.tryAgain")}
          >
            <RetryIcon className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {!failed && ready && !playing ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            togglePlayback();
          }}
          className="absolute grid h-14 w-14 place-items-center rounded-full bg-[var(--color-viewer-signal)] text-[var(--color-viewer-accent-ink)] shadow-[var(--shadow-card)] transition-transform motion-reduce:transition-none active:scale-[0.97] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--color-viewer-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-black"
          aria-label={t("a11y.playVideoButton")}
        >
          <PlayIcon className="h-6 w-6" />
        </button>
      ) : null}

      {!failed && (chromeVisible || !playing) ? (
        <div
          role="group"
          aria-label={t("a11y.videoControls")}
          className="absolute bottom-3 left-3 right-3 z-10 flex items-center gap-2 rounded-xl bg-black/65 px-2 py-1 text-white"
          onClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            onClick={togglePlayback}
            className={ghostButtonClass}
            aria-label={
              playing ? t("a11y.pauseVideo") : t("a11y.playVideoButton")
            }
          >
            {playing ? <PauseIcon className="h-4 w-4" /> : <PlayIcon className="h-4 w-4" />}
          </button>
          <span className="shrink-0 text-[11px] leading-4 tabular-nums text-white/85">
            {formatClock(current)} / {formatClock(duration)}
          </span>
          <input
            type="range"
            min={0}
            max={duration || 0}
            step={0.05}
            value={Math.min(current, duration || 0)}
            onChange={(event: ChangeEvent<HTMLInputElement>) =>
              seek(Number(event.target.value))
            }
            className="h-11 min-w-0 flex-1 cursor-pointer accent-[var(--color-viewer-signal)] focus-visible:outline-[color:var(--color-viewer-focus)]"
            aria-label={t("a11y.seekLabel", { label })}
          />
          <button
            type="button"
            data-media-mute-control="true"
            onClick={toggleMute}
            className={ghostButtonClass}
            aria-label={
              audio.muted ? t("a11y.unmuteVideo") : t("a11y.muteVideo")
            }
            aria-pressed={audio.muted}
          >
            {audio.muted ? (
              <MuteIcon className="h-4 w-4" />
            ) : (
              <VolumeIcon className="h-4 w-4" />
            )}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Fullscreen media viewer modelled on mobile `media-view.tsx`: photo zoom/pan,
 * swipe/keyboard gallery navigation, custom video controls, save/share actions
 * and auto-hiding chrome with safe-area padding.
 */
export function MediaLightbox({
  items,
  activeKey,
  ownKey,
  ownUrl,
  onActiveKeyChange,
  onClose,
}: MediaLightboxProps) {
  const { t } = useI18n();
  const rootRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const footerRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const zoomRef = useRef<MediaZoomHandle>(null);
  const createdUrlsRef = useRef<Set<string>>(new Set());
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const chromeRef = useRef(true);

  const active = useMemo(
    () => items.find((item) => item.key === activeKey) ?? null,
    [activeKey, items],
  );
  const activeIndex = useMemo(
    () => items.findIndex((item) => item.key === activeKey),
    [activeKey, items],
  );
  const media = active?.message.media ?? null;
  const activeIsVideo = active?.kind === "video";
  const activeViewOnce = Boolean(
    active?.message.view_once || media?.view_once,
  );
  // View-once bytes are only viewable when the row says they are kept or
  // explicitly revealed (`exportable` mirrors mediaExportable on mobile).
  const activeAllowed = active !== null && (!activeViewOnce || active.exportable);

  const [asset, setAsset] = useState<{ key: string; url: string } | null>(() =>
    ownKey && ownUrl ? { key: ownKey, url: ownUrl } : null,
  );
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [slow, setSlow] = useState(false);
  const [chrome, setChrome] = useState(true);
  const [zoomed, setZoomed] = useState(false);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [exporting, setExporting] = useState<"save" | "share" | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportFailedAction, setExportFailedAction] = useState<
    "save" | "share" | null
  >(null);
  const [notice, setNotice] = useState<string | null>(null);

  chromeRef.current = chrome;

  const kindLabel = active
    ? active.kind === "sticker"
      ? "Sticker"
      : active.kind === "video"
        ? "Video"
        : "Photo"
    : "Media";
  const kindLower = kindLabel.toLowerCase();
  const activeTitle = active ? `${kindLabel} from ${active.senderLabel}` : "Media";

  const goPrevious = useCallback(() => {
    if (activeIndex > 0) {
      const previous = items[activeIndex - 1];
      if (previous) onActiveKeyChange(previous.key);
    }
  }, [activeIndex, items, onActiveKeyChange]);

  const goNext = useCallback(() => {
    if (activeIndex >= 0 && activeIndex < items.length - 1) {
      const next = items[activeIndex + 1];
      if (next) onActiveKeyChange(next.key);
    }
  }, [activeIndex, items, onActiveKeyChange]);
  const goPreviousRef = useRef(goPrevious);
  goPreviousRef.current = goPrevious;
  const goNextRef = useRef(goNext);
  goNextRef.current = goNext;

  // Reset per-item transient state when navigating.
  useEffect(() => {
    setChrome(true);
    setZoomed(false);
    setVideoPlaying(false);
    setExportError(null);
    setExportFailedAction(null);
    setNotice(null);
    setExporting(null);
  }, [activeKey]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Load the active item lazily. The original row usually already has bytes.
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let created: string | null = null;
    setError(null);
    setSlow(false);
    if (!activeAllowed) {
      setAsset(null);
      return;
    }
    if (active.key === ownKey && ownUrl) {
      setAsset({ key: active.key, url: ownUrl });
      return;
    }
    setAsset(null);
    const slowTimer = window.setTimeout(() => setSlow(true), SLOW_FILE_MS);
    api
      .mediaBlob(active.mediaId, { reveal: active.reveal })
      .then((blob) => {
        if (cancelled) return;
        created = URL.createObjectURL(blob);
        createdUrlsRef.current.add(created);
        setAsset({ key: active.key, url: created });
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setError(errorTextFor(cause, active.kind, t));
      })
      .finally(() => {
        window.clearTimeout(slowTimer);
      });
    return () => {
      cancelled = true;
      window.clearTimeout(slowTimer);
      if (created) {
        createdUrlsRef.current.delete(created);
        URL.revokeObjectURL(created);
      }
    };
  }, [active, activeAllowed, activeKey, attempt, ownKey, ownUrl, t]);

  useEffect(
    () => () => {
      for (const url of createdUrlsRef.current) URL.revokeObjectURL(url);
      createdUrlsRef.current.clear();
    },
    [],
  );

  // Auto-hide chrome after a beat, like mobile; a paused video keeps controls.
  useEffect(() => {
    if (!chrome || zoomed) return;
    if (activeIsVideo && !videoPlaying) return;
    const timer = window.setTimeout(() => {
      const activeEl = document.activeElement;
      const focusedInChrome =
        activeEl instanceof HTMLElement &&
        Boolean(
          headerRef.current?.contains(activeEl) ||
            footerRef.current?.contains(activeEl),
        );
      if (!focusedInChrome) setChrome(false);
    }, CHROME_VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [activeIsVideo, activeKey, chrome, videoPlaying, zoomed]);

  // Modal focus handling, Escape/arrows and app-shell inert.
  useEffect(() => {
    restoreRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const shell = document.querySelector<HTMLElement>(".app-shell");
    shell?.setAttribute("inert", "");
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    rootRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      const target = event.target;
      const inControl =
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (event.key === "ArrowLeft" && !inControl) {
        event.preventDefault();
        goPreviousRef.current();
        return;
      }
      if (event.key === "ArrowRight" && !inControl) {
        event.preventDefault();
        goNextRef.current();
        return;
      }
      if (event.key === "Tab" && !chromeRef.current) {
        event.preventDefault();
        setChrome(true);
        window.requestAnimationFrame(() => closeRef.current?.focus());
        return;
      }
      if (event.key === "Tab" && rootRef.current) {
        const nodes = Array.from(
          rootRef.current.querySelectorAll<HTMLElement>(FOCUSABLE),
        ).filter((node) => node.offsetParent !== null && !node.closest("[inert]"));
        if (nodes.length === 0) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        if (!first || !last) return;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      shell?.removeAttribute("inert");
      restoreRef.current?.focus();
    };
  }, []);

  if (typeof document === "undefined") return null;

  const currentAsset = asset && asset.key === active?.key ? asset : null;
  const canExport = Boolean(active?.exportable && media && activeAllowed);

  async function loadBlobForExport(activeKeyForExport: string): Promise<Blob> {
    if (currentAsset && currentAsset.key === activeKeyForExport) {
      const response = await fetch(currentAsset.url);
      if (response.ok) return response.blob();
    }
    if (!active) throw new Error("missing media");
    return api.mediaBlob(active.mediaId, { reveal: active.reveal });
  }

  async function runExport(action: "save" | "share") {
    if (!active || !media || exporting || !active.exportable || !activeAllowed) {
      return;
    }
    const itemKey = active.key;
    const itemMedia = media;
    setExportError(null);
    setExportFailedAction(null);
    setNotice(null);
    setExporting(action);
    try {
      const blob = await loadBlobForExport(itemKey);
      const fileName = downloadFileName(itemMedia);
      const mimeType =
        blob.type || itemMedia.mime_type || "application/octet-stream";
      if (action === "save") {
        triggerDownload(blob, fileName);
        setNotice("Saved.");
      } else {
        const file =
          typeof File !== "undefined"
            ? new File([blob], fileName, { type: mimeType })
            : null;
        const canShareFiles =
          Boolean(file) &&
          typeof navigator !== "undefined" &&
          typeof navigator.share === "function" &&
          typeof navigator.canShare === "function" &&
          navigator.canShare({ files: [file as File] });
        if (canShareFiles && file) {
          try {
            await navigator.share({ files: [file], title: fileName });
            setNotice("Shared.");
          } catch (cause) {
            if (cause instanceof DOMException && cause.name === "AbortError") {
              return;
            }
            throw cause;
          }
        } else {
          triggerDownload(blob, fileName);
          setNotice("Sharing isn't available here, so the file was downloaded.");
        }
      }
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      setExportError(
        t(
          action === "save" ? "media.saveKindFailed" : "media.shareKindFailed",
          { kind: kindLower },
        ),
      );
      setExportFailedAction(action);
    } finally {
      setExporting(null);
    }
  }

  function retryLoad() {
    setError(null);
    setAttempt((value) => value + 1);
  }

  const chromeClass = `transition-opacity duration-200 motion-reduce:transition-none ${
    chrome ? "opacity-100" : "pointer-events-none opacity-0"
  }`;

  return createPortal(
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={activeTitle}
      tabIndex={-1}
      className="fixed inset-0 z-[80] flex flex-col overflow-hidden bg-black text-[color:var(--color-viewer-ink)] focus:outline-none"
      onFocusCapture={() => {
        if (!chrome) setChrome(true);
      }}
    >
      <header
        ref={headerRef}
        className={`relative z-20 flex shrink-0 items-center gap-3 bg-black/55 px-4 pb-3 pt-[calc(env(safe-area-inset-top,0px)+0.75rem)] ${chromeClass}`}
        inert={!chrome}
      >
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-medium leading-5 text-white">
            {kindLabel}
          </p>
          {active ? (
            <p className="truncate text-[11px] leading-4 text-white/70">
              {active.senderLabel} · {formatFullTimestamp(active.message.timestamp)}
            </p>
          ) : null}
        </div>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          className={ghostButtonClass}
          aria-label={`Close ${kindLower}`}
        >
          <CloseIcon className="h-[18px] w-[18px]" />
        </button>
      </header>

      <div className="relative min-h-0 flex-1 overflow-hidden">
        {!active ? (
          <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <AlertIcon className="h-6 w-6 text-white/80" />
            <p className="text-[13px] leading-5 text-white/80">This media is not available.</p>
          </div>
        ) : !activeAllowed ? (
          <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <AlertIcon className="h-6 w-6 text-white/80" />
            <p className="text-[13px] leading-5 text-white/85">
              {t("media.alreadyViewed")}
            </p>
            <p className="text-[11px] leading-4 text-white/70">
              {t("media.notKept")}
            </p>
          </div>
        ) : error ? (
          <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <AlertIcon className="h-6 w-6 text-white/80" />
            <p className="max-w-[18rem] text-[13px] leading-5 text-white/85">{error}</p>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                retryLoad();
              }}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/25 bg-black/45 px-3.5 text-[13px] font-medium text-white hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--color-viewer-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-black"
            >
              <RetryIcon className="h-4 w-4" />
              {t("common.tryAgain")}
            </button>
          </div>
        ) : !currentAsset ? (
          <div role="status" className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <div className="h-1 w-40 max-w-[60%] overflow-hidden rounded-full bg-white/20">
              <div className="h-full w-1/2 animate-pulse rounded-full bg-white motion-reduce:animate-none" />
            </div>
            <p className="text-[11px] leading-4 text-white/70">
              {slow
                ? t("settings.backupDrive.offload.file.slow")
                : `Loading ${kindLower}…`}
            </p>
          </div>
        ) : activeIsVideo ? (
            <LightboxVideo
              key={`${active.key}:${currentAsset.url}`}
              src={currentAsset.url}
              label={`${kindLabel} from ${active.senderLabel}`}
              chromeVisible={chrome}
              onToggleChrome={() => setChrome((value) => !value)}
              onPlayingChange={setVideoPlaying}
            />
          ) : (
            <MediaZoomableImage
              ref={zoomRef}
              key={active.key}
              src={currentAsset.url}
              alt={`${kindLabel} from ${active.senderLabel}`}
              intrinsicWidth={media?.width ?? null}
              intrinsicHeight={media?.height ?? null}
              resetKey={active.key}
              onZoomChange={(nextZoomed) => {
                setZoomed(nextZoomed);
                if (nextZoomed) setChrome(false);
              }}
              onTap={() => setChrome((value) => !value)}
              onSwipe={(direction) => {
                if (direction === "previous") goPrevious();
                else goNext();
              }}
              onDismiss={onClose}
              swipeEnabled={items.length > 1}
              hasPrevious={activeIndex > 0}
              hasNext={activeIndex >= 0 && activeIndex < items.length - 1}
            />
          )
        }
      </div>

      <footer
        ref={footerRef}
        className={`relative z-20 shrink-0 space-y-2 bg-black/55 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom,0px)+0.75rem)] ${chromeClass}`}
        inert={!chrome}
      >
        {exportError ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-[11px] leading-4 text-[color:var(--color-viewer-danger)]">
            <span>{exportError}</span>
            {exportFailedAction ? (
              <button
                type="button"
                onClick={() => void runExport(exportFailedAction)}
                disabled={exporting !== null}
                className="min-h-11 rounded-lg px-2 text-[13px] font-medium text-white underline decoration-white/40 underline-offset-4 disabled:opacity-45"
              >
                {t("common.tryAgain")}
              </button>
            ) : null}
          </div>
        ) : null}

        {exporting ? (
          <div className="space-y-1" role="status" aria-live="polite">
            <p className="text-[11px] leading-4 text-white/80">
              {exporting === "save" ? `Saving ${kindLower}…` : `Preparing ${kindLower}…`}
            </p>
            <div
              className="h-1 w-full overflow-hidden rounded-full bg-white/20"
              role="progressbar"
              aria-label={exporting === "save" ? "Saving media" : "Preparing media"}
            >
              <div className="h-full w-1/2 animate-pulse rounded-full bg-[var(--color-viewer-signal)] motion-reduce:animate-none" />
            </div>
          </div>
        ) : null}

        {notice ? (
          <p role="status" className="text-[11px] leading-4 text-[color:var(--color-viewer-signal)]">
            {notice}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          {items.length > 1 ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={goPrevious}
                disabled={activeIndex <= 0}
                className={ghostButtonClass}
                aria-label="Previous media"
              >
                <ChevronLeftIcon className="h-4 w-4" />
              </button>
              <span className="min-w-10 text-center text-[11px] leading-4 tabular-nums text-white/75">
                {activeIndex + 1} / {items.length}
              </span>
              <button
                type="button"
                onClick={goNext}
                disabled={activeIndex < 0 || activeIndex >= items.length - 1}
                className={ghostButtonClass}
                aria-label="Next media"
              >
                <ChevronRightIcon className="h-4 w-4" />
              </button>
            </div>
          ) : null}

          {!activeIsVideo && active && currentAsset ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => zoomRef.current?.zoomOut()}
                className={ghostButtonClass}
                aria-label="Zoom out"
              >
                <ZoomOutIcon className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => zoomRef.current?.zoomIn()}
                className={ghostButtonClass}
                aria-label="Zoom in"
              >
                <ZoomInIcon className="h-4 w-4" />
              </button>
            </div>
          ) : null}

          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {canExport ? (
              <>
                <button
                  type="button"
                  onClick={() => void runExport("save")}
                  disabled={exporting !== null}
                  className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/25 bg-black/45 px-3.5 text-[13px] font-medium text-white hover:bg-white/15 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--color-viewer-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-black disabled:cursor-not-allowed disabled:opacity-45"
                  aria-label={`Save ${kindLower}`}
                >
                  <DownloadIcon className="h-4 w-4" />
                  <span>Save</span>
                </button>
                <button
                  type="button"
                  onClick={() => void runExport("share")}
                  disabled={exporting !== null}
                  className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/25 bg-black/45 px-3.5 text-[13px] font-medium text-white hover:bg-white/15 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--color-viewer-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-black disabled:cursor-not-allowed disabled:opacity-45"
                  aria-label={`Share ${kindLower}`}
                >
                  <ShareIcon className="h-4 w-4" />
                  <span>Share</span>
                </button>
              </>
            ) : (
              <p className="text-[11px] leading-4 text-white/65">
                This {kindLower} is not kept on this server.
              </p>
            )}
          </div>
        </div>

        {active && media ? (
          <p className="truncate text-[11px] leading-4 text-white/60">
            {activeIsVideo
              ? "Tap the video to show controls."
              : "Double-tap or pinch to zoom. Drag while zoomed. Swipe to browse."}
            {media.width && media.height ? ` · ${media.width} × ${media.height}` : ""}
            {media.size_bytes > 0 ? ` · ${mediaKindText(media.kind)}` : ""}
          </p>
        ) : null}
      </footer>
    </div>,
    document.body,
  );
}
