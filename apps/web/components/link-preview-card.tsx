"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";

import { useAuth } from "@/components/providers";
import { ExternalIcon, ShareIcon } from "@/components/ui/icons";
import { useOptionalToast } from "@/components/ui/toast";
import { API_ORIGIN } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import {
  buildLinkPreviewSharePayload,
  shareOrCopy,
  shareToastKey,
} from "@/lib/share";
import {
  LINK_PREVIEW_I18N_KEYS,
  linkPreviewEndpointPath,
  linkPreviewFallbackCard,
  linkPreviewImageProxyPath,
  isSafeHttpUrl,
  normalizeLinkPreview,
  normalizeLinkPreviewCard,
  normalizeUrl,
  type LinkPreview,
  type LinkPreviewCardModel,
} from "@/lib/link-preview";

const CACHE_TTL_MS = 30 * 60 * 1000;
const FAILURE_TTL_MS = 2 * 60 * 1000;
const MAX_CACHE_ENTRIES = 80;
const REQUEST_TIMEOUT_MS = 10_000;

const previewCache = new Map<string, { preview: LinkPreview; expiresAt: number }>();
const failureCache = new Map<string, number>();
const pendingRequests = new Map<string, Promise<LinkPreview | null>>();

function cachedPreview(url: string): LinkPreview | null {
  const entry = previewCache.get(url);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    previewCache.delete(url);
    return null;
  }
  previewCache.delete(url);
  previewCache.set(url, entry);
  return entry.preview;
}

function storePreview(url: string, preview: LinkPreview): void {
  if (previewCache.size >= MAX_CACHE_ENTRIES && !previewCache.has(url)) {
    const oldest = previewCache.keys().next().value;
    if (oldest !== undefined) previewCache.delete(oldest);
  }
  previewCache.set(url, { preview, expiresAt: Date.now() + CACHE_TTL_MS });
  failureCache.delete(url);
}

function failureRemaining(url: string): number {
  const until = failureCache.get(url);
  if (until === undefined) return 0;
  const remaining = until - Date.now();
  if (remaining <= 0) {
    failureCache.delete(url);
    return 0;
  }
  return remaining;
}

function storeFailure(url: string): void {
  const now = Date.now();
  for (const [key, until] of failureCache) {
    if (until <= now) failureCache.delete(key);
  }
  failureCache.set(url, now + FAILURE_TTL_MS);
}

function requestPreview(url: string, token: string | null): Promise<LinkPreview | null> {
  const cached = cachedPreview(url);
  if (cached) return Promise.resolve(cached);
  if (failureRemaining(url) > 0) return Promise.resolve(null);
  const endpoint = linkPreviewEndpointPath(url);
  if (!endpoint) return Promise.resolve(null);
  const pending = pendingRequests.get(url);
  if (pending) return pending;

  let request: Promise<LinkPreview | null>;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const headers: Record<string, string> = { Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  request = fetch(`${API_ORIGIN}${endpoint}`, {
    headers,
    signal: controller.signal,
  })
    .then(async (response) => {
      if (!response.ok) throw new Error(`Link preview failed (${response.status})`);
      const preview = normalizeLinkPreview(await response.json());
      if (!preview) throw new Error("Invalid link preview response");
      storePreview(url, preview);
      return preview;
    })
    .catch(() => {
      storeFailure(url);
      return null;
    })
    .finally(() => {
      window.clearTimeout(timer);
      pendingRequests.delete(url);
    });
  pendingRequests.set(url, request);
  return request;
}

/** Fetch a proxied preview image with the session token and expose a blob URL. */
function useProxyImage(
  rawUrl: string | null,
  token: string | null,
  disabled: boolean,
): string | null {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    setSrc(null);
    if (disabled || !rawUrl) return;
    const path = linkPreviewImageProxyPath(rawUrl);
    if (!path) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    const controller = new AbortController();
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    fetch(`${API_ORIGIN}${path}`, { headers, signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`Preview image failed (${response.status})`);
        return response.blob();
      })
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => {
        // Missing image or offline: the card falls back to its letter tile.
      });
    return () => {
      cancelled = true;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [disabled, rawUrl, token]);

  return src;
}

function FallbackCard({
  card,
  hintId,
  label,
  hint,
}: {
  card: LinkPreviewCardModel;
  hintId: string;
  label: string;
  hint: string;
}) {
  return (
    <a
      href={card.href}
      target="_blank"
      rel="noreferrer noopener"
      aria-label={label}
      aria-describedby={hintId}
      title={hint}
      className="block w-full overflow-hidden rounded-[12px] border border-[color-mix(in_srgb,currentColor_20%,transparent)] bg-[color-mix(in_srgb,currentColor_8%,transparent)] text-inherit no-underline transition-[opacity,transform] duration-150 hover:opacity-90 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
    >
      <span className="flex items-center gap-2 px-2.5 py-2">
        <span
          aria-hidden="true"
          className="grid h-7 w-7 shrink-0 place-items-center rounded-[8px] bg-[color-mix(in_srgb,currentColor_12%,transparent)] text-micro font-semibold leading-none"
        >
          {card.faviconLetter}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1 text-micro leading-[15.4px] opacity-75">
            <span className="truncate">{card.host}</span>
            <ExternalIcon className="h-3 w-3 shrink-0" />
          </span>
          <span className="block truncate text-meta font-medium leading-[18px]">
            {card.title}
          </span>
        </span>
      </span>
    </a>
  );
}

function SkeletonCard({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-label={label}
      aria-busy="true"
      className="overflow-hidden rounded-[12px] border border-[color-mix(in_srgb,currentColor_20%,transparent)] bg-[color-mix(in_srgb,currentColor_8%,transparent)]"
    >
      <span
        aria-hidden="true"
        className="block aspect-video w-full bg-[color-mix(in_srgb,currentColor_10%,transparent)]"
      />
      <span aria-hidden="true" className="flex flex-col gap-1.5 px-2.5 py-2">
        <span className="block h-2.5 w-[42%] rounded bg-[color-mix(in_srgb,currentColor_12%,transparent)]" />
        <span className="block h-3 w-[88%] rounded bg-[color-mix(in_srgb,currentColor_12%,transparent)]" />
        <span className="block h-2.5 w-[72%] rounded bg-[color-mix(in_srgb,currentColor_12%,transparent)]" />
      </span>
    </div>
  );
}

function LinkPreviewCardInner({
  url,
  className = "",
  disabled = false,
}: {
  url: string;
  className?: string;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const toast = useOptionalToast();
  const { token } = useAuth();
  const hintId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [model, setModel] = useState<LinkPreviewCardModel | null>(() => {
    const normalized = normalizeUrl(url);
    if (!normalized) return null;
    const cached = cachedPreview(normalized);
    return cached ? normalizeLinkPreviewCard(cached) : null;
  });
  const [failed, setFailed] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [faviconFailed, setFaviconFailed] = useState(false);

  const fallback = useMemo(() => linkPreviewFallbackCard(url), [url]);
  const imageSrc = useProxyImage(
    disabled || imageFailed || !model?.imageUrl ? null : model.imageUrl,
    token,
    disabled,
  );
  const faviconSrc = useProxyImage(
    disabled || faviconFailed || !model?.faviconUrl ? null : model.faviconUrl,
    token,
    disabled,
  );

  useEffect(() => {
    if (disabled || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const node = containerRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "120px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [disabled]);

  useEffect(() => {
    if (disabled || !visible || model || failed || !fallback) return;
    const normalized = normalizeUrl(url);
    if (!normalized) {
      setFailed(true);
      return;
    }
    if (failureRemaining(normalized) > 0) {
      setFailed(true);
      return;
    }
    let alive = true;
    void requestPreview(normalized, token).then((preview) => {
      if (!alive) return;
      if (preview) {
        setModel(normalizeLinkPreviewCard(preview));
        setFailed(false);
      } else {
        setFailed(true);
      }
    });
    return () => {
      alive = false;
    };
  }, [disabled, failed, fallback, model, token, url, visible]);

  if (disabled || !fallback) return null;

  const hint = t(LINK_PREVIEW_I18N_KEYS.hint);
  const target = model ?? fallback;
  if (!target || !isSafeHttpUrl(target.href)) return null;
  const label = t(LINK_PREVIEW_I18N_KEYS.open, {
    title: target.title || target.siteName || target.host,
  });

  async function shareLink() {
    if (sharing || !target) return;
    setSharing(true);
    try {
      const result = await shareOrCopy(
        buildLinkPreviewSharePayload({
          url: target.href,
          title: model && !model.isFallback ? model.title : target.title,
          description: model && !model.isFallback ? model.description : null,
          siteName: model && !model.isFallback ? model.siteName : target.siteName,
        }),
      );
      const key = shareToastKey(result);
      if (key) {
        toast?.pushToast({
          message: t(key),
          tone: result === "copied" ? "success" : "error",
        });
      }
    } finally {
      setSharing(false);
    }
  }

  let content;
  if (model && !model.isFallback) {
    const showImage = Boolean(imageSrc) && !imageFailed;
    const showFavicon = Boolean(faviconSrc) && !faviconFailed;
    content = (
      <a
        href={model.href}
        target="_blank"
        rel="noreferrer noopener"
        aria-label={label}
        aria-describedby={hintId}
        title={hint}
        className="block w-full overflow-hidden rounded-[12px] border border-[color-mix(in_srgb,currentColor_20%,transparent)] bg-[color-mix(in_srgb,currentColor_8%,transparent)] text-inherit no-underline transition-[opacity,transform] duration-150 hover:opacity-90 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
      >
        {showImage ? (
          <span className="block aspect-video w-full overflow-hidden bg-[color-mix(in_srgb,currentColor_10%,transparent)]">
            <img
              src={imageSrc ?? undefined}
              alt=""
              loading="lazy"
              decoding="async"
              onError={() => setImageFailed(true)}
              className="h-full w-full object-cover"
            />
          </span>
        ) : null}
        <span className="flex flex-col gap-1 px-2.5 py-2">
          <span className="flex items-center gap-1 text-micro leading-[15.4px] opacity-75">
            {showFavicon ? (
              <img
                src={faviconSrc ?? undefined}
                alt=""
                loading="lazy"
                decoding="async"
                onError={() => setFaviconFailed(true)}
                className="h-3.5 w-3.5 shrink-0 rounded-[4px]"
              />
            ) : (
              <span
                aria-hidden="true"
                className="grid h-4 w-4 shrink-0 place-items-center rounded-[4px] bg-[color-mix(in_srgb,currentColor_12%,transparent)] text-[9px] font-semibold leading-none"
              >
                {model.faviconLetter}
              </span>
            )}
            <span className="min-w-0 flex-1 truncate">{model.siteName}</span>
            <ExternalIcon className="h-3 w-3 shrink-0" />
          </span>
          <span className="line-clamp-2 text-meta font-medium leading-[18px]">
            {model.title}
          </span>
          {model.description ? (
            <span className="line-clamp-2 text-micro leading-[15.4px] opacity-75">
              {model.description}
            </span>
          ) : null}
        </span>
      </a>
    );
  } else if (model || failed || !visible) {
    content = (
      <FallbackCard card={model ?? fallback} hintId={hintId} label={label} hint={hint} />
    );
  } else {
    content = <SkeletonCard label={t(LINK_PREVIEW_I18N_KEYS.loading)} />;
  }

  return (
    <div ref={containerRef} className={`w-[236px] max-w-full ${className}`}>
      {content}
      <div className="mt-1 flex justify-end">
        <button
          type="button"
          onClick={() => void shareLink()}
          disabled={sharing}
          aria-label={t("share.link")}
          title={t("share.link")}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2.5 text-micro font-medium leading-[15.4px] text-current opacity-75 transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:cursor-not-allowed disabled:opacity-45"
        >
          <ShareIcon className="h-4 w-4 shrink-0" />
          {t("common.share")}
        </button>
      </div>
      <span id={hintId} className="sr-only">
        {hint}
      </span>
    </div>
  );
}

/**
 * Compact, bubble-aware link preview card. Metadata and proxied images are
 * fetched only while the card is near the viewport, sanitized through
 * `lib/link-preview`, and painted with currentColor mixes so incoming,
 * outgoing and every appearance mode keep readable contrast.
 */
export function LinkPreviewCard(props: {
  url: string;
  className?: string;
  disabled?: boolean;
}) {
  return <LinkPreviewCardInner key={props.url} {...props} />;
}
