"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PointerEvent as ReactPointerEvent } from "react";

import { PlusIcon } from "@/components/ui/icons";
import { api } from "@/lib/api";
import {
  AVATAR_ZOOM_MAX,
  AVATAR_ZOOM_MIN,
  AVATAR_ZOOM_STEP,
  avatarFileName,
  clampAvatarPan,
  clampAvatarZoom,
  loadViewerPhoto,
  nextAvatarZoom,
  type ViewerPhoto,
} from "@/lib/avatar-viewer";
import { useI18n } from "@/lib/i18n";

interface AvatarViewerProps {
  name: string;
  /** API path of the list photo; the full variant is derived from it. */
  path: string;
  /** Object URL already on screen, shown until the full photo is ready. */
  previewUrl: string;
  onClose: () => void;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

function MinusIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path d="M5 12h14" />
    </svg>
  );
}

const LIGHTBOX_BUTTON =
  "inline-flex min-h-11 select-none items-center justify-center gap-2 rounded-xl border px-3.5 text-sm font-medium transition-[opacity,transform] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-backdrop)] disabled:cursor-not-allowed disabled:opacity-45 disabled:active:scale-100";
const LIGHTBOX_SECONDARY =
  "border-[color-mix(in_srgb,var(--color-spine-ink)_24%,transparent)] bg-[color-mix(in_srgb,var(--color-spine-ink)_12%,transparent)] text-[var(--color-spine-ink)] hover:bg-[color-mix(in_srgb,var(--color-spine-ink)_18%,transparent)]";
const LIGHTBOX_PRIMARY =
  "border-[var(--color-spine-ink)] bg-[var(--color-spine-ink)] text-[var(--color-shell)] hover:opacity-90";
const ICON_BUTTON =
  "grid h-11 w-11 shrink-0 place-items-center rounded-xl text-[var(--color-spine-ink)] transition-colors hover:bg-[color-mix(in_srgb,var(--color-spine-ink)_14%,transparent)] active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-35 disabled:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-backdrop)]";

/**
 * Full-screen profile photo lightbox. Mounted only while open, so closing
 * cancels the full-size request and releases its object URL. The photo zooms
 * with the toolbar, wheel, double tap or pinch, and pans while zoomed.
 */
export function AvatarViewer({
  name,
  path,
  previewUrl,
  onClose,
}: AvatarViewerProps) {
  const { t } = useI18n();
  const [photo, setPhoto] = useState<(ViewerPhoto & { url: string }) | null>(
    null,
  );
  const [failed, setFailed] = useState(false);
  const [shown, setShown] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  const panelRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const panRef = useRef(pan);
  panRef.current = pan;
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ distance: number; zoom: number } | null>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    panX: number;
    panY: number;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let url: string | null = null;
    setPhoto(null);
    setFailed(false);
    setShown(false);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    loadViewerPhoto(
      path,
      (target, signal) => api.avatarPhoto(target, signal),
      controller.signal,
    )
      .then((loaded) => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(loaded.blob);
        setPhoto({ ...loaded, url });
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);

  // Focus trap, Escape, scroll lock and app-shell inert, matching Modal.
  useEffect(() => {
    const restore =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    closeRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const shell = document.querySelector<HTMLElement>(".app-shell");
    const hadInert = shell?.hasAttribute("inert") ?? false;
    if (shell && !hadInert) shell.setAttribute("inert", "");

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !panelRef.current) return;
      const nodes = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE),
      ).filter((node) => node.offsetParent !== null);
      if (nodes.length === 0) return;
      const firstNode = nodes[0];
      const lastNode = nodes.at(-1);
      if (!firstNode || !lastNode) return;
      if (event.shiftKey && document.activeElement === firstNode) {
        event.preventDefault();
        event.stopImmediatePropagation();
        lastNode.focus();
      } else if (!event.shiftKey && document.activeElement === lastNode) {
        event.preventDefault();
        event.stopImmediatePropagation();
        firstNode.focus();
      } else if (!panelRef.current.contains(document.activeElement)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        firstNode.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.body.style.overflow = previousOverflow;
      if (shell && !hadInert) shell.removeAttribute("inert");
      restore?.focus();
    };
  }, []);

  // The wheel is a passive listener unless attached directly with passive:false.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const delta = event.deltaY < 0 ? AVATAR_ZOOM_STEP : -AVATAR_ZOOM_STEP;
      applyZoom(nextAvatarZoom(zoomRef.current, delta));
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, []);

  const file = photo
    ? new File([photo.blob], avatarFileName(name, photo.blob.type), {
        type: photo.blob.type || "image/jpeg",
      })
    : null;
  const canShare =
    file !== null &&
    typeof navigator !== "undefined" &&
    typeof navigator.canShare === "function" &&
    navigator.canShare({ files: [file] });

  function save() {
    if (!photo || !file) return;
    const anchor = document.createElement("a");
    anchor.href = photo.url;
    anchor.download = file.name;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }

  async function share() {
    if (!file) return;
    setNotice(null);
    try {
      await navigator.share({ files: [file] });
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      setNotice(t("avatar.shareFailed"));
    }
  }

  function applyZoom(next: number) {
    const clamped = clampAvatarZoom(next);
    setZoom(clamped);
    setPan((current) => {
      if (clamped <= 1) return { x: 0, y: 0 };
      const rect = frameRef.current?.getBoundingClientRect();
      if (!rect) return current;
      return clampAvatarPan(current, clamped, rect.width, rect.height);
    });
  }

  function zoomBy(delta: number) {
    applyZoom(nextAvatarZoom(zoomRef.current, delta));
  }

  function toggleZoom() {
    if (zoomRef.current > AVATAR_ZOOM_MIN) {
      applyZoom(AVATAR_ZOOM_MIN);
    } else {
      applyZoom(2.5);
    }
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const pointers = pointersRef.current;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      if (a && b) {
        pinchRef.current = {
          distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
          zoom: zoomRef.current,
        };
      }
      dragRef.current = null;
    } else if (pointers.size === 1 && zoomRef.current > AVATAR_ZOOM_MIN) {
      dragRef.current = {
        startX: event.clientX,
        startY: event.clientY,
        panX: panRef.current.x,
        panY: panRef.current.y,
      };
      setDragging(true);
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best effort on older browsers.
    }
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const pointers = pointersRef.current;
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size >= 2 && pinchRef.current) {
      const [a, b] = [...pointers.values()];
      if (!a || !b) return;
      const distance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      applyZoom(
        pinchRef.current.zoom * (distance / pinchRef.current.distance),
      );
      return;
    }
    if (!dragRef.current || zoomRef.current <= AVATAR_ZOOM_MIN) return;
    const rect = frameRef.current?.getBoundingClientRect();
    if (!rect) return;
    const next = clampAvatarPan(
      {
        x: dragRef.current.panX + (event.clientX - dragRef.current.startX),
        y: dragRef.current.panY + (event.clientY - dragRef.current.startY),
      },
      zoomRef.current,
      rect.width,
      rect.height,
    );
    setPan(next);
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const pointers = pointersRef.current;
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinchRef.current = null;
    if (pointers.size === 0) {
      dragRef.current = null;
      setDragging(false);
    } else if (pointers.size === 1 && zoomRef.current > AVATAR_ZOOM_MIN) {
      const [point] = [...pointers.values()];
      if (point) {
        dragRef.current = {
          startX: point.x,
          startY: point.y,
          panX: panRef.current.x,
          panY: panRef.current.y,
        };
      }
    }
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Already released.
    }
  }

  const status =
    notice ??
    (failed || (photo && !photo.full)
      ? t("avatar.smallOnly")
      : photo
        ? null
        : t("avatar.loadingFull"));

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-label={`${name} — profile photo`}
      tabIndex={-1}
      className="fixed inset-0 z-[70] flex flex-col bg-[color-mix(in_srgb,var(--color-backdrop)_94%,transparent)] text-[var(--color-spine-ink)] outline-none"
    >
      <div className="flex shrink-0 items-center justify-between gap-3 px-3 pt-[max(0.5rem,var(--safe-top))] pb-2 sm:px-5">
        <p className="min-w-0 flex-1 truncate px-1 text-[0.9375rem] leading-6 font-medium">
          {name}
        </p>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label={t("common.close")}
          className={ICON_BUTTON}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.6}
            strokeLinecap="round"
            aria-hidden="true"
            focusable="false"
            className="h-5 w-5"
          >
            <path d="m5 5 14 14M19 5 5 19" />
          </svg>
        </button>
      </div>

      <div
        ref={stageRef}
        className="flex min-h-0 flex-1 items-center justify-center px-3"
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <div
          ref={frameRef}
          className={`relative h-[min(68dvh,calc(100vw-1.5rem))] w-[min(68dvh,calc(100vw-1.5rem))] max-h-full max-w-full touch-none overflow-hidden rounded-[var(--radius-control)] bg-[color-mix(in_srgb,var(--color-spine-ink)_6%,transparent)] ${
            zoom > AVATAR_ZOOM_MIN ? "cursor-grab" : ""
          } ${dragging ? "cursor-grabbing" : ""}`}
          onDoubleClick={toggleZoom}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          <div
            className="absolute inset-0 origin-center will-change-transform"
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
              transition: dragging
                ? "none"
                : "transform var(--motion-base) var(--ease-out)",
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewUrl}
              alt={name}
              draggable={false}
              className="absolute inset-0 h-full w-full object-contain select-none"
            />
            {photo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={photo.url}
                alt=""
                draggable={false}
                decoding="async"
                onLoad={() => setShown(true)}
                className={`absolute inset-0 h-full w-full object-contain select-none transition-opacity duration-200 ${
                  shown ? "opacity-100" : "opacity-0"
                }`}
              />
            ) : null}
          </div>
        </div>
      </div>

      <div className="flex shrink-0 flex-col gap-2 px-4 pt-2 pb-[max(0.75rem,var(--safe-bottom))] sm:px-6">
        <div className="mx-auto flex w-full max-w-xl flex-wrap items-center justify-between gap-2">
          <div
            className="flex items-center gap-1 rounded-xl border border-[color-mix(in_srgb,var(--color-spine-ink)_20%,transparent)] bg-[color-mix(in_srgb,var(--color-backdrop)_55%,transparent)] p-1"
            role="group"
            aria-label="Photo zoom"
          >
            <button
              type="button"
              onClick={() => zoomBy(-AVATAR_ZOOM_STEP)}
              disabled={zoom <= AVATAR_ZOOM_MIN}
              aria-label="Zoom out"
              className={ICON_BUTTON}
            >
              <MinusIcon className="h-[18px] w-[18px]" />
            </button>
            <button
              type="button"
              onClick={() => applyZoom(AVATAR_ZOOM_MIN)}
              disabled={zoom <= AVATAR_ZOOM_MIN}
              aria-label="Reset zoom"
              className={`${ICON_BUTTON} min-w-14 px-2 text-xs font-medium tabular-nums`}
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => zoomBy(AVATAR_ZOOM_STEP)}
              disabled={zoom >= AVATAR_ZOOM_MAX}
              aria-label="Zoom in"
              className={ICON_BUTTON}
            >
              <PlusIcon className="h-[18px] w-[18px]" />
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {canShare ? (
              <button
                type="button"
                onClick={() => void share()}
                className={`${LIGHTBOX_BUTTON} ${LIGHTBOX_SECONDARY}`}
              >
                {t("avatar.share")}
              </button>
            ) : null}
            <button
              type="button"
              onClick={save}
              disabled={!photo}
              className={`${LIGHTBOX_BUTTON} ${LIGHTBOX_PRIMARY}`}
            >
              {t("avatar.save")}
            </button>
          </div>
        </div>
        <p
          className="min-h-4 text-center text-[0.6875rem] leading-4 text-[var(--color-spine-soft)]"
          role="status"
        >
          {status}
        </p>
        <p className="text-center text-[0.6875rem] leading-4 text-[var(--color-spine-soft)]">
          Double tap or use the controls to zoom
        </p>
      </div>
    </div>,
    document.body,
  );
}
