"use client";

import { useEffect, useRef, useState } from "react";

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
  /** Open the photo in full quality on click. Not for use inside a button. */
  viewable?: boolean;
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
  const decorative = !label && !canOpen && viewing === null;
  const toneClass =
    tone === "unread"
      ? "border-ink bg-ink text-paper"
      : "border-rule bg-paper-sunk text-moss";

  function failImage() {
    if (!cacheKey) return;
    markAvatarFailure(cacheKey);
    setImage((current) => (current?.key === cacheKey ? null : current));
    setFailed(true);
  }

  return (
    <span
      ref={containerRef}
      aria-hidden={decorative ? true : undefined}
      role={label && !showImage ? "img" : undefined}
      aria-label={label && !showImage ? label : undefined}
      className={`avatar relative inline-grid shrink-0 place-items-center overflow-hidden rounded-full border font-semibold uppercase ${toneClass} ${className}`}
      style={{
        width: size,
        height: size,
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
          className="absolute inset-0 cursor-zoom-in rounded-full"
        />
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
