"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import type { Message } from "@ppipac/contracts";

import { Button } from "@/components/ui/button";
import {
  DownloadIcon,
  EyeIcon,
  FileIcon,
  ImageIcon,
  PauseIcon,
  PlayIcon,
} from "@/components/ui/icons";
import { ApiError, api } from "@/lib/api";
import { formatBytes, formatDuration } from "@/lib/format";

type MediaStatus = "idle" | "loading" | "ready" | "gone" | "locked" | "error";

interface MediaViewProps {
  message: Message;
  senderLabel: string;
  onUpdated: (message: Message) => void;
}

function isGone(error: unknown): boolean {
  return error instanceof ApiError && error.kind === "gone";
}

function isLocked(error: unknown): boolean {
  return error instanceof ApiError && error.kind === "locked";
}

export function MediaView({ message, senderLabel, onUpdated }: MediaViewProps) {
  const media = message.media;
  const isViewOnce = message.view_once;
  const archivedCopy = message.deleted && Boolean(media);
  const [status, setStatus] = useState<MediaStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [confirmReveal, setConfirmReveal] = useState(false);
  const objectUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    };
  }, []);

  function setBlob(blob: Blob) {
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    const next = URL.createObjectURL(blob);
    objectUrlRef.current = next;
    setUrl(next);
    setStatus("ready");
  }

  function handleFailure(cause: unknown) {
    if (isGone(cause)) {
      setStatus("gone");
      return;
    }
    if (isLocked(cause)) {
      setStatus("locked");
      return;
    }
    setStatus("error");
    setError(cause instanceof Error ? cause.message : "Media could not be loaded.");
  }

  // Auto-load ordinary media. View-once and documents wait for an explicit
  // action so the media endpoint's one-time rules are respected.
  useEffect(() => {
    if (!media || media.kind === "document") return;
    if (isViewOnce && !archivedCopy) return;
    let cancelled = false;
    setStatus("loading");
    setError(null);
    api
      .mediaBlob(media.id, { reveal: archivedCopy || revealed })
      .then((blob) => {
        if (cancelled) return;
        setBlob(blob);
      })
      .catch((cause: unknown) => {
        if (!cancelled) handleFailure(cause);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media?.id, isViewOnce, archivedCopy]);

  async function openOnce() {
    if (!media || busy) return;
    setBusy(true);
    setError(null);
    setStatus("loading");
    try {
      // `open=1` is the commit: the server serves the bytes once and records
      // the view itself, so marking it locally first would make this 410.
      const blob = await api.mediaBlob(media.id, { open: true });
      setBlob(blob);
      setOpened(true);
      await api.markViewed(message.id);
      onUpdated({ ...message, viewed_at: new Date().toISOString() });
    } catch (cause) {
      handleFailure(cause);
    } finally {
      setBusy(false);
    }
  }

  async function reveal() {
    if (!media || busy) return;
    setBusy(true);
    setError(null);
    setConfirmReveal(false);
    try {
      const updated = await api.revealMessage(message.id);
      onUpdated(updated);
      setRevealed(true);
      const refreshed = updated.media ?? media;
      const blob = await api.mediaBlob(refreshed.id, { reveal: true });
      setBlob(blob);
      setOpened(true);
    } catch (cause) {
      handleFailure(cause);
    } finally {
      setBusy(false);
    }
  }

  async function downloadDocument() {
    if (!media || busy) return;
    setBusy(true);
    setError(null);
    try {
      const blob = await api.mediaBlob(media.id, { reveal: isViewOnce });
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = media.file_name ?? "ppipac-media";
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
      if (isViewOnce) {
        setOpened(true);
        setRevealed(true);
        setBlob(blob);
      }
    } catch (cause) {
      handleFailure(cause);
    } finally {
      setBusy(false);
    }
  }

  if (!media) return null;

  const dimensions =
    media.width && media.height
      ? `${media.width} × ${media.height}`
      : null;
  const description = media.file_name
    ? `${media.kind === "image" ? "Photo" : "Media"} from ${senderLabel}: ${media.file_name}`
    : `${media.kind === "image" ? "Photo" : "Media"} from ${senderLabel}`;

  if (status === "gone") {
    if (!isViewOnce) {
      return (
        <div className="rounded-md border border-outline-variant bg-surface-container-low px-4 py-3">
          <p className="text-body-small text-on-surface">This media is no longer available.</p>
          <p className="mt-1 text-label-small text-on-surface-variant">
            The server returned 410 Gone. The message remains in the history, but
            the file cannot be downloaded.
          </p>
        </div>
      );
    }
    return (
      <div className="rounded-md border border-outline-variant bg-surface-container-low px-4 py-3">
        <p className="text-body-small text-on-surface">This view-once media has already been opened.</p>
        <p className="mt-1 text-label-small text-on-surface-variant">
          It is archived on the server. Reveal it to keep it in this history.
        </p>
        {!revealed ? (
          <Button
            variant="secondary"
            size="sm"
            className="mt-2"
            onClick={() => setConfirmReveal(true)}
          >
            Reveal archived media
          </Button>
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
    return (
      <div className="rounded-md border border-outline-variant bg-surface-container-low px-4 py-3 text-body-small text-on-surface-variant">
        Vault locked. Unlock to view this media.
      </div>
    );
  }

  if (isViewOnce && !opened && !revealed && !message.viewed_at && !archivedCopy) {
    return (
      <div className="rounded-md border border-outline-variant bg-surface-container-low px-4 py-3">
        <p className="flex items-center gap-2 text-label-large text-on-surface">
          <EyeIcon className="h-4 w-4" />
          View once · {media.kind}
        </p>
        <p className="mt-1 text-label-small text-on-surface-variant">
          Opening records the view. The media is then served once; after that it
          becomes an archived copy you can reveal.
        </p>
        <Button
          variant="secondary"
          size="sm"
          className="mt-3"
          onClick={openOnce}
          disabled={busy}
        >
          {busy ? "Opening…" : "Open once"}
        </Button>
      </div>
    );
  }

  if (isViewOnce && !opened && !revealed && !archivedCopy) {
    return (
      <div className="rounded-md border border-outline-variant bg-surface-container-low px-4 py-3">
        <p className="text-body-small text-on-surface">Opened once.</p>
        <p className="mt-1 text-label-small text-on-surface-variant">
          The one-time copy is consumed. You can reveal the archived copy from
          your server.
        </p>
        {!confirmReveal ? (
          <Button
            variant="secondary"
            size="sm"
            className="mt-2"
            onClick={() => setConfirmReveal(true)}
          >
            Reveal archived media
          </Button>
        ) : (
          <RevealConfirm
            busy={busy}
            onCancel={() => setConfirmReveal(false)}
            onConfirm={reveal}
          />
        )}
      </div>
    );
  }

  if (
    media.kind !== "document" &&
    (status === "loading" || (status === "idle" && !url))
  ) {
    return (
      <div
        className="skeleton w-full border border-outline-variant"
        style={{
          aspectRatio:
            media.width && media.height
              ? `${media.width} / ${media.height}`
              : "4 / 3",
          maxHeight: "28rem",
        }}
        aria-label={`Loading ${media.kind}`}
      />
    );
  }

  if (status === "error") {
    return (
      <div className="rounded-md border border-outline-variant bg-surface-container-low px-4 py-3 text-body-small text-on-surface-variant">
        {error ?? "This media could not be loaded."}
      </div>
    );
  }

  if (media.kind === "document") {
    return (
      <div className="flex items-center gap-3 rounded-md border border-outline-variant bg-surface-container-low px-4 py-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-secondary-container text-on-secondary-container">
          <FileIcon className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-body-medium text-on-surface" title={media.file_name ?? undefined}>
            {media.file_name ?? "Document"}
          </p>
          <p className="text-label-small text-on-surface-variant">
            {formatBytes(media.size_bytes)}
            {dimensions ? ` · ${dimensions}` : ""}
          </p>
        </div>
        {url ? (
          <a
            href={url}
            download={media.file_name ?? undefined}
            className="m3-state inline-flex min-h-10 items-center gap-1.5 rounded-full border border-outline px-4 text-label-large text-primary"
          >
            <DownloadIcon className="h-4 w-4" />
            Download
          </a>
        ) : (
          <Button variant="secondary" size="sm" onClick={downloadDocument} disabled={busy}>
            <DownloadIcon className="h-4 w-4" />
            {busy ? "Opening…" : "Download"}
          </Button>
        )}
      </div>
    );
  }

  if (!url) {
    return (
      <div className="rounded-md border border-outline-variant bg-surface-container-low px-4 py-3 text-body-small text-on-surface-variant">
        Media is not available.
      </div>
    );
  }

  const aspect =
    media.width && media.height ? `${media.width} / ${media.height}` : undefined;

  switch (media.kind) {
    case "image":
      return (
        <figure className="max-w-full">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={url}
            alt={description}
            loading="lazy"
            className="block max-h-[28rem] w-auto max-w-full rounded-md border border-outline-variant bg-surface-container-low object-contain"
            style={aspect ? { aspectRatio: aspect } : undefined}
          />
          {media.file_name ? (
            <figcaption className="mt-1 text-label-small text-on-surface-variant">
              {media.file_name}
              {dimensions ? ` · ${dimensions}` : ""}
            </figcaption>
          ) : null}
        </figure>
      );
    case "sticker":
      return (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt={description}
          loading="lazy"
          className="block max-h-40 w-auto max-w-40 object-contain"
        />
      );
    case "video":
      return (
        <div className="max-w-full overflow-hidden rounded-md border border-outline-variant">
          <video
            src={url}
            controls
            preload="metadata"
            className="block max-h-[28rem] w-full bg-scrim"
            style={aspect ? { aspectRatio: aspect } : undefined}
            aria-label={description}
          />
          <p className="flex items-center gap-2 border-t border-outline-variant bg-surface px-2 py-1 text-label-small text-on-surface-variant">
            <PlayIcon className="h-3 w-3" />
            {media.file_name ?? "Video"}
            {media.duration_ms ? ` · ${formatDuration(media.duration_ms)}` : ""}
          </p>
        </div>
      );
    case "audio": {
      const transcript =
        message.raw_metadata &&
        typeof message.raw_metadata.transcript === "string" &&
        message.raw_metadata.transcript.trim()
          ? message.raw_metadata.transcript.trim()
          : null;
      return (
        <VoicePlayer
          url={url}
          durationMs={media.duration_ms}
          fileName={media.file_name}
          description={description}
          transcript={transcript}
        />
      );
    }
    default:
      return (
        <a href={url} download={media.file_name ?? undefined} className="text-body-medium text-primary underline">
          Download {media.file_name ?? "media"}
        </a>
      );
  }
}

function VoicePlayer({
  url,
  durationMs,
  fileName,
  description,
  transcript,
}: {
  url: string;
  durationMs: number | null;
  fileName: string | null;
  description: string;
  transcript: string | null;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(
    durationMs && durationMs > 0 ? durationMs / 1000 : 0,
  );
  const [speed, setSpeed] = useState(1);
  const [transcriptOpen, setTranscriptOpen] = useState(false);

  const bars = Array.from({ length: 42 }, (_, index) => 22 + ((index * 19) % 68));
  const progress = duration > 0 ? Math.min(1, current / duration) : 0;

  function toggle() {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      void audio.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    } else {
      audio.pause();
      setPlaying(false);
    }
  }

  function seek(value: number) {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(value)) return;
    audio.currentTime = value;
    setCurrent(value);
  }

  function cycleSpeed() {
    const next = speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1;
    setSpeed(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  }

  return (
    <div className="rounded-md border border-outline-variant bg-surface-container-low px-4 py-2">
      <div className="flex items-center gap-2 text-label-small text-on-surface-variant">
        <span className="inline-flex items-center gap-1">
          <ImageIcon className="h-3.5 w-3.5" />
          Voice message
        </span>
        <span>·</span>
        <span className="tabular-nums">
          {formatClock(current)} / {formatClock(duration)}
        </span>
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
        className="sr-only"
      />

      <div className="mt-1.5 flex items-center gap-2">
        <button
          type="button"
          onClick={toggle}
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary text-on-primary max-md:h-12 max-md:w-12"
          aria-label={playing ? "Pause voice message" : "Play voice message"}
        >
          {playing ? <PauseIcon className="h-4 w-4" /> : <PlayIcon className="h-4 w-4" />}
        </button>

        <div className="relative min-w-0 flex-1">
          <div className="flex h-8 items-center gap-[2px]" aria-hidden="true">
            {bars.map((height, index) => (
              <span
                key={index}
                className={`w-full ${
                  index / bars.length <= progress ? "bg-primary" : "bg-outline-variant"
                }`}
                style={{ height: `${height}%` }}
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
            className="absolute inset-0 h-8 w-full cursor-pointer opacity-0"
            aria-label="Seek voice message"
          />
        </div>

        <button
          type="button"
          onClick={cycleSpeed}
          className="min-h-10 shrink-0 rounded-full border border-outline px-3 text-label-medium tabular-nums text-on-surface-variant hover:text-on-surface max-md:min-h-12"
          aria-label={`Playback speed ${speed} times. Change speed.`}
        >
          {speed}x
        </button>
        <a
          href={url}
          download={fileName ?? "voice-message"}
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-on-surface-variant hover:text-on-surface max-md:h-12 max-md:w-12"
          aria-label="Download voice message"
        >
          <DownloadIcon className="h-4 w-4" />
        </a>
      </div>

      {transcript ? (
        <div className="mt-1.5 border-t border-outline-variant pt-1.5">
          <button
            type="button"
            onClick={() => setTranscriptOpen((value) => !value)}
            aria-expanded={transcriptOpen}
            className="text-label-large text-primary underline underline-offset-4"
          >
            {transcriptOpen ? "Hide transcript" : "Show transcript"}
          </button>
          {transcriptOpen ? (
            <p className="mt-1 text-body-small text-on-surface">{transcript}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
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
    <div className="mt-3 border-t border-outline-variant pt-3">
      <p className="text-label-small text-on-surface-variant">
        Reveal archived media? This was meant to be viewed once. Revealing keeps
        it in your history and is recorded by the server.
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={onConfirm} disabled={busy}>
          {busy ? "Revealing…" : "Reveal archived media"}
        </Button>
        <Button variant="quiet" size="sm" onClick={onCancel} disabled={busy}>
          Keep hidden
        </Button>
      </div>
    </div>
  );
}
