//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Image } from "expo-image";

import { createStyles, useThemeVersion, colors } from "@/lib/theme";
import { Icon } from "./ui/icons";

/**
 * A still frame for a video tile.
 *
 * `expo-image` decodes pictures only, so a `file://…/VID_1234.mp4` would paint
 * an empty tile. `expo-video-thumbnails` extracts one small frame instead of
 * decoding the clip.
 *
 * Frames are cached by video URI and produced at most a few at a time: a fast
 * scroll through a camera roll of clips would otherwise queue dozens of
 * decoders and make the grid stutter. The module is imported lazily so the web
 * build (where the screen is unreachable) never loads it.
 */

const CACHE_LIMIT = 240;
const CONCURRENCY = 3;

const cache = new Map<string, string>();
const queue: { uri: string; resolve: (uri: string | null) => void }[] = [];
let active = 0;

function remember(uri: string, thumbnail: string) {
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(uri, thumbnail);
}

function pump() {
  while (active < CONCURRENCY && queue.length > 0) {
    const job = queue.shift();
    if (!job) return;
    active += 1;
    void import("expo-video-thumbnails")
      .then((module) =>
        module.getThumbnailAsync(job.uri, { time: 0, quality: 0.4 }),
      )
      .then((result) => {
        remember(job.uri, result.uri);
        job.resolve(result.uri);
      })
      .catch(() => job.resolve(null))
      .finally(() => {
        active -= 1;
        pump();
      });
  }
}

function requestThumbnail(uri: string): Promise<string | null> {
  const cached = cache.get(uri);
  if (cached) return Promise.resolve(cached);
  return new Promise((resolve) => {
    queue.push({ uri, resolve });
    pump();
  });
}

export function GalleryVideoThumb({ uri }: { uri: string }) {
  useThemeVersion();
  const [thumbnail, setThumbnail] = useState<string | null>(
    () => cache.get(uri) ?? null,
  );

  useEffect(() => {
    let alive = true;
    if (!thumbnail) {
      void requestThumbnail(uri).then((next) => {
        if (alive && next) setThumbnail(next);
      });
    }
    return () => {
      alive = false;
    };
  }, [thumbnail, uri]);

  if (!thumbnail) {
    return (
      <View style={[StyleSheet.absoluteFill, styles.fallback]}>
        <Icon name="video" size={20} color={colors.muted} />
      </View>
    );
  }
  return (
    <Image
      source={{ uri: thumbnail }}
      style={StyleSheet.absoluteFill}
      contentFit="cover"
      transition={80}
      cachePolicy="memory-disk"
      accessibilityIgnoresInvertColors
    />
  );
}

const styles = createStyles(() => ({
  fallback: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.sunk,
  },
}));
