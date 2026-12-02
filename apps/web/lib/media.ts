import type { MediaKind } from "@ppipac/contracts";

export function mediaKindForFile(file: File): MediaKind {
  const type = file.type.toLowerCase();
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  return "document";
}
