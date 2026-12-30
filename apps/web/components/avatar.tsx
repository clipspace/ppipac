"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { AvatarViewer } from "@/components/avatar-viewer";
import { api } from "@/lib/api";
import {
  avatarFailureRetryAfter,
  avatarRetryUrl,
  avatarUrlCache,
  canFetchSenderAvatar,
  chatAvatarPath,
  forgetAvatarFailure,
  isAvatarMissing,
  markAvatarFailure,
  senderAvatarPath,
} from "@/lib/avatars";
import { initials } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

/** Retries after a failed load, per visible period, before resting on initials. */
const MAX_AVATAR_ATTEMPTS = 3;

type VisibilityListener = (visible: boolean) => void;
const visibilityListeners = new Map<Element, VisibilityListener>();
let visibilityObserver: IntersectionObserver | null = null;

/**
 * One IntersectionObserver for every avatar on the page. The chat list renders
 * every row, so an observer per row would be thousands of them.
 */
function observeVisibility(
  node: Element,
  listener: VisibilityListener,
): () => void {
  if (typeof IntersectionObserver === "undefined") {
    listener(true);
    return () => {};
  }
  if (!visibilityObserver) {
    visibilityObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          visibilityListeners.get(entry.target)?.(entry.isIntersecting);
        }
      },
      { rootMargin: "200px" },
    );
  }
  visibilityListeners.set(node, listener);
  visibilityObserver.observe(node);
  return () => {
    visibilityListeners.delete(node);
    visibilityObserver?.unobserve(node);
    if (visibilityListeners.size === 0) {
      visibilityObserver?.disconnect();
      visibilityObserver = null;
    }
  };
}

const RING_CLASS: Record<NonNullable<AvatarProps["ring"]>, string> = {
  none: "",
  signal: "ring-2 ring-signal ring-offset-2 ring-offset-paper",
  success: "ring-2 ring-success ring-offset-2 ring-offset-paper",
};

interface AvatarProps {
  name: string;
  size?: number;
  /**
   * Direct image URL used when no authenticated chat/sender endpoint applies.
   * Chat and sender photos are fetched with the session token instead.
   */
  src?: string | null;
  chatId?: string;
  senderId?: string;
  /** False means the source has no profile photos; draw initials only. */
  enabled?: boolean;
  /** Load immediately instead of waiting for the viewport. */
  eager?: boolean;
  /** Stronger fallback for unread chat rows. */
  tone?: "default" | "unread";
  /**
   * Accessible name for standalone use. Omitted by default because every
   * current placement already shows the name next to the avatar; a labelled
   * avatar would announce it twice.
   */
  label?: string;
  /** Open the photo in full-screen lightbox on click. Not for use inside a button. */
  viewable?: boolean;
  /** Mobile-style online dot at the corner of the avatar. */
  online?: boolean;
  /** Accessible text for the presence dot; defaults to "Online" when online. */
  presenceLabel?: string;
  /** Status ring around the photo: signal for attention, success for online. */
  ring?: "none" | "signal" | "success";
  /** Corner badge, e.g. the small source monogram on inbox rows. */
  badge?: ReactNode;
  className?: string;
}

/**
 * A profile photo with initials as the fallback. Authenticated photos are
 * fetched as blobs and shown through an object URL, so the bearer token never
 * appears in the image URL. Failures are remembered for a short TTL, retried a
 * bounded number of times with a cache-busting parameter, and then rest on
 * initials instead of looping.
 */
export function Avatar({
  name,
  size = 36,
  src = null,
  chatId,
  senderId,
  enabled = true,
  eager = false,
  tone = "default",
  label,
  viewable = false,
  online = false,
  presenceLabel,
  ring = "none",
  badge,
  className = "",
}: AvatarProps) {
  const { t } = useI18n();
  const cleanName = name.trim() || "?";
  const cleanChatId = chatId?.trim() ?? "";
  const cleanSenderId = senderId?.trim() ?? "";
  const wantsSender = senderId !== undefined;
  const hasAuthTarget =
    enabled &&
    cleanChatId.length > 0 &&
    (!wantsSender || canFetchSenderAvatar(cleanSenderId, true));
  const authPath = hasAuthTarget
    ? wantsSender
      ? senderAvatarPath(cleanChatId, cleanSenderId)
      : chatAvatarPath(cleanChatId)
    : null;
  const directSrc =
    enabled && !authPath && src && src.trim() ? src.trim() : null;
  const cacheKey = authPath
    ? `auth:${authPath}`
    : directSrc
      ? `src:${directSrc}`
      : null;

  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(
    () => cacheKey === null || isAvatarMissing(cacheKey),
  );
  const [image, setImage] = useState<{ key: string; url: string } | null>(null);
  const [directLoadedKey, setDirectLoadedKey] = useState<string | null>(null);
  const [inView, setInView] = useState(eager);
  const [viewing, setViewing] = useState<{ path: string; url: string } | null>(
    null,
  );
  const containerRef = useRef<HTMLSpanElement>(null);
  const wasVisibleRef = useRef(eager);
  const shouldLoad = eager || inView;

  // A new chat/sender/source (or a disabled slot) must not inherit the old
  // key's failure, request counter or loaded photo.
  useEffect(() => {
    setAttempt(0);
    setImage(null);
    setDirectLoadedKey(null);
    setViewing(null);
    setFailed(cacheKey === null || isAvatarMissing(cacheKey));
  }, [cacheKey]);

  // Observe rows while they are mounted; leaving the viewport releases the
  // object URL so a long inbox does not retain every photo it ever showed.
  useEffect(() => {
    if (eager || !authPath) return;
    const node = containerRef.current;
    if (!node) return;
    return observeVisibility(node, setInView);
  }, [authPath, eager]);

  // Each time the row becomes visible again it may retry from scratch; a
  // permanently broken avatar gets three tries per visit, not an endless loop.
  useEffect(() => {
    if (shouldLoad && !wasVisibleRef.current) setAttempt(0);
    wasVisibleRef.current = shouldLoad;
  }, [shouldLoad]);

  useEffect(() => {
    if (shouldLoad) return;
    setImage(null);
  }, [shouldLoad]);

  // Retry after the failure TTL, with linear backoff and a hard cap.
  useEffect(() => {
    if (!failed || !cacheKey || !shouldLoad || attempt >= MAX_AVATAR_ATTEMPTS) {
      return;
    }
    const remaining = avatarFailureRetryAfter(cacheKey);
    const delay = remaining > 0 ? remaining + 250 : 0;
    const timer = window.setTimeout(() => {
      setFailed(false);
      setAttempt((value) => value + 1);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [attempt, cacheKey, failed, shouldLoad]);

  useEffect(() => {
    if (!authPath || !cacheKey || !shouldLoad || failed) return;
    if (isAvatarMissing(cacheKey)) {
      setFailed(true);
      return;
    }
    const controller = new AbortController();
    const requestPath = avatarRetryUrl(authPath, attempt);
    // A retry must not be answered by the object URL cached from the load
    // that just failed to display.
    if (attempt > 0) avatarUrlCache.invalidate(cacheKey);
    let cancelled = false;
    let release: (() => void) | null = null;
    avatarUrlCache
      .acquire(
        cacheKey,
        (signal) => api.avatarBlob(requestPath, signal),
        controller.signal,
      )
      .then((handle) => {
        if (cancelled) {
          handle.release();
          return;
        }
        release = handle.release;
        forgetAvatarFailure(cacheKey);
        setImage({ key: cacheKey, url: handle.url });
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        if (cause instanceof DOMException && cause.name === "AbortError") {
          return;
        }
        markAvatarFailure(cacheKey);
        setImage((current) => (current?.key === cacheKey ? null : current));
        setFailed(true);
      });
    return () => {
      cancelled = true;
      controller.abort();
      release?.();
    };
  }, [attempt, authPath, cacheKey, failed, shouldLoad]);

  const authImage = image?.key === cacheKey ? image.url : null;
  const showDirectImage = directSrc !== null && !failed;
  const directImageReady = showDirectImage && directLoadedKey === cacheKey;
  const showImage = authImage !== null || directImageReady;
  const canOpen = viewable && authPath !== null && authImage !== null;
  const accessiblePresence = presenceLabel ?? (online ? "Online" : undefined);
  const decorative =
    !label && !canOpen && viewing === null && !accessiblePresence;
  const toneClass =
    tone === "unread"
      ? "border-transparent bg-ink text-paper"
      : "border-transparent bg-wash text-ink";

  function failImage() {
    if (!cacheKey) return;
    markAvatarFailure(cacheKey);
    setImage((current) => (current?.key === cacheKey ? null : current));
    setFailed(true);
  }

  const dotSize = Math.max(8, Math.round(size * 0.3));

  return (
    <span
      ref={containerRef}
      aria-hidden={decorative ? true : undefined}
      role={label && !showImage ? "img" : undefined}
      aria-label={label && !showImage ? label : undefined}
      data-tone={tone}
      className={`avatar-root relative inline-flex shrink-0 ${className}`}
      style={{ width: size, height: size }}
    >
      <span
        className={`avatar relative inline-grid h-full w-full place-items-center overflow-hidden rounded-full border font-semibold uppercase ${toneClass} ${RING_CLASS[ring]}`}
        style={{
          fontSize: Math.max(10, Math.round(size * 0.36)),
          lineHeight: 1,
        }}
      >
        {showImage ? null : <span aria-hidden="true">{initials(name)}</span>}

        {authImage ? (
          <img
            src={authImage}
            alt={label ?? ""}
            loading={eager ? "eager" : "lazy"}
            decoding="async"
            draggable={false}
            onError={failImage}
            className="absolute inset-0 h-full w-full object-cover"
          />
        ) : null}

        {showDirectImage ? (
          <img
            src={avatarRetryUrl(directSrc, attempt)}
            alt={directImageReady ? (label ?? "") : ""}
            loading={eager ? "eager" : "lazy"}
            decoding="async"
            draggable={false}
            onLoad={() => {
              if (cacheKey) setDirectLoadedKey(cacheKey);
            }}
            onError={failImage}
            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-150 ${
              directImageReady ? "opacity-100" : "opacity-0"
            }`}
          />
        ) : null}

        {canOpen ? (
          <button
            type="button"
            onClick={() => setViewing({ path: authPath, url: authImage })}
            aria-label={t("avatar.open", { name: cleanName })}
            aria-haspopup="dialog"
            className="absolute inset-0 cursor-zoom-in rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
          />
        ) : null}
      </span>

      {accessiblePresence ? (
        <span className="sr-only">{accessiblePresence}</span>
      ) : null}

      {online ? (
        <span
          aria-hidden="true"
          className={`absolute bottom-0 grid place-items-center rounded-full border-2 border-paper bg-success ${
            badge ? "left-0" : "right-0"
          }`}
          style={{ width: dotSize, height: dotSize }}
        />
      ) : null}

      {badge ? (
        <span className="pointer-events-none absolute -right-0.5 -bottom-0.5 inline-flex">
          {badge}
        </span>
      ) : null}

      {viewing ? (
        <AvatarViewer
          name={cleanName}
          path={viewing.path}
          previewUrl={viewing.url}
          onClose={() => setViewing(null)}
        />
      ) : null}
    </span>
  );
}
