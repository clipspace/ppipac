"use client";

import {
  EyeIcon,
  FileIcon,
  ImageIcon,
  MicIcon,
  PlayIcon,
  PollIcon,
  StickerIcon,
} from "@/components/ui/icons";

/** Small icon that hints at a quoted message's media/voice/view-once kind. */
export function ReplyKindIcon({
  kind,
  mediaKind,
  viewOnce = false,
  className = "h-3.5 w-3.5 shrink-0",
}: {
  kind?: string | null;
  mediaKind?: string | null;
  viewOnce?: boolean;
  className?: string;
}) {
  if (viewOnce) return <EyeIcon className={className} />;
  if (kind === "voice") return <MicIcon className={className} />;
  if (kind === "poll") return <PollIcon className={className} />;
  switch (mediaKind ?? kind) {
    case "image":
      return <ImageIcon className={className} />;
    case "video":
      return <PlayIcon className={className} />;
    case "audio":
      return <MicIcon className={className} />;
    case "document":
      return <FileIcon className={className} />;
    case "sticker":
      return <StickerIcon className={className} />;
    default:
      return null;
  }
}
