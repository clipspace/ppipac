"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { api } from "@/lib/api";
import {
  avatarFileName,
  loadViewerPhoto,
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

/** Mounted only while open, so closing cancels the full-size request. */
export function AvatarViewer({ name, path, previewUrl, onClose }: AvatarViewerProps) {
  const { t } = useI18n();
  const [photo, setPhoto] = useState<(ViewerPhoto & { url: string }) | null>(null);
  const [failed, setFailed] = useState(false);
  const [shown, setShown] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let url: string | null = null;
    setPhoto(null);
    setFailed(false);
    setShown(false);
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

  const status =
    notice ??
    (failed || (photo && !photo.full)
      ? t("avatar.smallOnly")
      : photo
        ? null
        : t("avatar.loadingFull"));

  return (
    <Modal
      open
      onClose={onClose}
      title={name}
      width="md"
      footer={
        <>
          <p className="mr-auto text-xs text-moss" role="status">
            {status}
          </p>
          {canShare ? (
            <Button variant="secondary" size="sm" onClick={() => void share()}>
              {t("avatar.share")}
            </Button>
          ) : null}
          <Button size="sm" onClick={save} disabled={!photo}>
            {t("avatar.save")}
          </Button>
        </>
      }
    >
      <div className="relative mx-auto aspect-square w-full max-w-[70vh] overflow-hidden rounded-control bg-paper-sunk">
        <img
          src={previewUrl}
          alt={name}
          draggable={false}
          className="absolute inset-0 h-full w-full object-contain"
        />
        {photo ? (
          <img
            src={photo.url}
            alt=""
            decoding="async"
            onLoad={() => setShown(true)}
            className={`absolute inset-0 h-full w-full object-contain transition-opacity duration-200 ${
              shown ? "opacity-100" : "opacity-0"
            }`}
          />
        ) : null}
      </div>
    </Modal>
  );
}
