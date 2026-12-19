import { memo, useEffect, useState } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { useReducedMotion } from "react-native-reanimated";

import { AppText } from "./ui/app-text";
import { useVideoInViewport } from "./video-visibility";
import type { LinkPreview } from "@/lib/link-preview";
import {
  fetchLinkPreview,
  getCachedLinkPreview,
} from "@/lib/link-preview-client";
import { colors, fonts, radius, rules } from "@/lib/theme";

const CARD_WIDTH = 236;
const IMAGE_ASPECT_RATIO = 16 / 9;

interface LinkPreviewCardProps {
  /** Normalized URL extracted from the message text. */
  url: string;
  /** Message id, used to wait until the row is actually on screen. */
  messageId: string;
  /** Maximum card width in px, derived from the bubble column. */
  maxWidth: number;
}

function hostLabel(preview: LinkPreview): string {
  try {
    return new URL(preview.final_url || preview.url).hostname.replace(/^www\./i, "");
  } catch {
    return preview.url;
  }
}

function PreviewSkeleton({ width }: { width: number }) {
  return (
    <View
      style={[styles.card, { width }]}
      accessibilityLabel="Loading link preview"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={[styles.imageFrame, styles.skeletonImage]} />
      <View style={styles.body}>
        <View style={[styles.skeletonLine, { width: "45%" }]} />
        <View style={[styles.skeletonLine, styles.skeletonTitle, { width: "88%" }]} />
        <View style={[styles.skeletonLine, { width: "72%" }]} />
      </View>
    </View>
  );
}

function LinkPreviewCardInner({
  url,
  messageId,
  maxWidth,
}: LinkPreviewCardProps) {
  const reduced = useReducedMotion();
  const inViewport = useVideoInViewport(messageId);
  const [preview, setPreview] = useState<LinkPreview | null>(() =>
    getCachedLinkPreview(url),
  );
  const [failed, setFailed] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [faviconFailed, setFaviconFailed] = useState(false);

  useEffect(() => {
    if (!inViewport || preview || failed) return;
    const controller = new AbortController();
    let mounted = true;
    fetchLinkPreview(url, controller.signal)
      .then((next) => {
        if (!mounted) return;
        setPreview(next);
        setFailed(false);
      })
      .catch(() => {
        if (!mounted || controller.signal.aborted) return;
        setFailed(true);
      });
    return () => {
      mounted = false;
      controller.abort();
    };
  }, [inViewport, preview, failed, url]);

  if (failed) return null;
  const width = Math.max(80, Math.min(CARD_WIDTH, maxWidth));
  if (!preview) {
    return inViewport ? <PreviewSkeleton width={width} /> : null;
  }

  const hasMetadata = Boolean(
    preview.title || preview.description || preview.site_name || preview.image_url,
  );
  if (!hasMetadata) return null;

  const siteName = preview.site_name ?? hostLabel(preview);
  const title = preview.title ?? siteName;
  const description =
    preview.description && preview.description !== title ? preview.description : null;
  const imageUrl = imageFailed ? null : preview.image_url;
  const faviconUrl = faviconFailed ? null : preview.favicon_url;
  const open = preview.final_url || preview.url;

  const openLink = () => {
    void Linking.openURL(open).catch(() => undefined);
  };

  return (
    <Pressable
      onPress={openLink}
      accessibilityRole="link"
      accessibilityLabel={`Open link preview: ${title}`}
      accessibilityHint="Opens the link in your browser"
      style={({ pressed }) => [styles.card, { width }, pressed ? styles.pressed : null]}
    >
      {imageUrl ? (
        <View style={styles.imageFrame}>
          <Image
            source={{ uri: imageUrl }}
            style={styles.image}
            contentFit="cover"
            transition={reduced ? 0 : 180}
            recyclingKey={imageUrl}
            onError={() => setImageFailed(true)}
            accessible={false}
          />
        </View>
      ) : null}
      <View style={styles.body}>
        <View style={styles.siteRow}>
          {faviconUrl ? (
            <Image
              source={{ uri: faviconUrl }}
              style={styles.favicon}
              contentFit="cover"
              transition={0}
              recyclingKey={faviconUrl}
              onError={() => setFaviconFailed(true)}
              accessible={false}
            />
          ) : (
            <View style={styles.faviconFallback}>
              <AppText
                variant="micro"
                color={colors.text}
                style={styles.faviconLetter}
              >
                {siteName.trim().slice(0, 1).toUpperCase() || "•"}
              </AppText>
            </View>
          )}
          <AppText
            variant="micro"
            color={colors.muted}
            numberOfLines={1}
            style={styles.siteName}
          >
            {siteName}
          </AppText>
        </View>
        <AppText
          variant="body"
          color={colors.text}
          numberOfLines={2}
          style={styles.title}
        >
          {title}
        </AppText>
        {description ? (
          <AppText
            variant="micro"
            color={colors.muted}
            numberOfLines={2}
            style={styles.description}
          >
            {description}
          </AppText>
        ) : null}
      </View>
    </Pressable>
  );
}

/**
 * Compact rich link preview shown inside a text bubble: 16:9 image, favicon and
 * site name, bold title and a two-line description. Fetches only while the row
 * is on screen and aborts on scroll-away/unmount.
 *
 * The inner state is keyed by URL so a recycled FlashList row can never paint
 * or open the previous message's preview for a frame.
 */
export const LinkPreviewCard = memo(function LinkPreviewCard(
  props: LinkPreviewCardProps,
) {
  return <LinkPreviewCardInner key={props.url} {...props} />;
});

const styles = StyleSheet.create({
  card: {
    marginTop: 4,
    borderRadius: radius.card,
    overflow: "hidden",
    backgroundColor: colors.raised,
    borderWidth: rules.line,
    borderColor: colors.edge,
  },
  pressed: { opacity: 0.88 },
  imageFrame: {
    width: "100%",
    aspectRatio: IMAGE_ASPECT_RATIO,
    backgroundColor: colors.surface,
  },
  image: { width: "100%", height: "100%" },
  skeletonImage: { backgroundColor: colors.skeleton, opacity: 0.55 },
  body: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 3,
  },
  siteRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  favicon: {
    width: 14,
    height: 14,
    borderRadius: 4,
    backgroundColor: colors.surface,
  },
  faviconFallback: {
    width: 14,
    height: 14,
    borderRadius: 4,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.skeleton,
  },
  faviconLetter: {
    fontSize: 9,
    lineHeight: 11,
    fontFamily: fonts.uiSemibold,
  },
  siteName: {
    flex: 1,
    letterSpacing: 0.1,
  },
  title: {
    fontFamily: fonts.uiSemibold,
    fontSize: 13.5,
    lineHeight: 18,
  },
  description: {
    lineHeight: 15,
  },
  skeletonLine: {
    height: 9,
    borderRadius: 4,
    backgroundColor: colors.skeleton,
    opacity: 0.55,
  },
  skeletonTitle: { height: 12, opacity: 0.7 },
});
