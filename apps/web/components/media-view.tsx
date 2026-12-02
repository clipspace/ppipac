"use client";

import { useEffect, useRef, useState } from "react";
import type { Message } from "@ppipac/contracts";

import { Button } from "@/components/ui/button";
import {
  DownloadIcon,
  EyeIcon,
  FileIcon,
  ImageIcon,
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
      await api.markViewed(message.id);
      const blob = await api.mediaBlob(media.id);
      setBlob(blob);
      setOpened(true);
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
        <div className="border border-rule bg-paper px-3 py-3">
          <p className="text-xs text-ink">This media is no longer available.</p>
          <p className="mt-1 text-2xs leading-5 text-moss">
            The server returned 410 Gone. The message remains in the history, but
            the file cannot be downloaded.
          </p>
        </div>
      );
    }
    return (
      <div className="border border-rule bg-paper px-3 py-3">
        <p className="text-xs text-ink">This view-once media has already been opened.</p>
        <p className="mt-1 text-2xs leading-5 text-moss">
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
      <div className="border border-rule bg-paper px-3 py-3 text-xs text-moss">
        Vault locked. Unlock to view this media.
      </div>
    );
  }

  if (isViewOnce && !opened && !revealed && !message.viewed_at && !archivedCopy) {
    return (
      <div className="border border-rule bg-paper px-3 py-4">
        <p className="flex items-center gap-2 text-xs font-medium text-ink">
          <EyeIcon className="h-4 w-4" />
          View once · {media.kind}
        </p>
        <p className="mt-1 text-2xs leading-5 text-moss">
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
      <div className="border border-rule bg-paper px-3 py-3">
        <p className="text-xs text-ink">Opened once.</p>
        <p className="mt-1 text-2xs leading-5 text-moss">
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
        className="skeleton w-full border border-rule"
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
      <div className="border border-rule bg-paper px-3 py-3 text-xs text-moss">
        {error ?? "This media could not be loaded."}
      </div>
    );
  }

  if (media.kind === "document") {
    return (
      <div className="flex items-center gap-3 border border-rule bg-paper px-3 py-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center border border-rule text-ink">
          <FileIcon className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm text-ink" title={media.file_name ?? undefined}>
            {media.file_name ?? "Document"}
          </p>
          <p className="text-2xs text-moss">
            {formatBytes(media.size_bytes)}
            {dimensions ? ` · ${dimensions}` : ""}
          </p>
        </div>
        {url ? (
          <a
            href={url}
            download={media.file_name ?? undefined}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-control border border-edge px-2.5 text-xs font-medium text-ink hover:bg-paper-sunk"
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
      <div className="border border-rule bg-paper px-3 py-3 text-xs text-moss">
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
            className="block max-h-[28rem] w-auto max-w-full border border-rule bg-paper-sunk object-contain"
            style={aspect ? { aspectRatio: aspect } : undefined}
          />
          {media.file_name ? (
            <figcaption className="mt-1 text-2xs text-moss">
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
        <div className="max-w-full border border-rule">
          <video
            src={url}
            controls
            preload="metadata"
            className="block max-h-[28rem] w-full bg-black"
            style={aspect ? { aspectRatio: aspect } : undefined}
            aria-label={description}
          />
          <p className="flex items-center gap-2 border-t border-rule bg-paper px-2 py-1 text-2xs text-moss">
            <PlayIcon className="h-3 w-3" />
            {media.file_name ?? "Video"}
            {media.duration_ms ? ` · ${formatDuration(media.duration_ms)}` : ""}
          </p>
        </div>
      );
    case "audio":
      return (
        <div className="border border-rule bg-paper px-3 py-2">
          <p className="mb-1 flex items-center gap-2 text-2xs text-moss">
            <ImageIcon className="h-3.5 w-3.5" />
            Voice message
            {media.duration_ms ? ` · ${formatDuration(media.duration_ms)}` : ""}
          </p>
          <audio src={url} controls preload="metadata" className="w-full min-w-56" aria-label={description}>
            <track kind="captions" />
          </audio>
        </div>
      );
    default:
      return (
        <a href={url} download={media.file_name ?? undefined} className="text-sm underline">
          Download {media.file_name ?? "media"}
        </a>
      );
  }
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
    <div className="mt-3 border-t border-rule pt-3">
      <p className="text-2xs leading-5 text-moss">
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
