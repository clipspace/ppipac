import { memo, useEffect, useMemo, useState } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { useReducedMotion } from "react-native-reanimated";

import { AppText } from "./ui/app-text";
import { IconButton } from "./ui/button";
import { InstagramReelCard } from "./instagram-reel-card";
import { useVideoInViewport } from "./video-visibility";
import { isInstagramReelUrl } from "@/lib/instagram-reel-link";
import type { LinkPreview } from "@/lib/link-preview";
import {
  fetchLinkPreview,
  getCachedLinkPreview,
  linkPreviewFailureRemaining,
  linkPreviewImageSource,
} from "@/lib/link-preview-client";
import { autoDownloadAllowed, shouldAutoLoadLinkPreview } from "@/lib/data-saver";
import { colors, fonts, radius, rules } from "@/lib/theme";
import { buildLinkSharePayload, shareText } from "@/lib/share";
import { useI18n } from "@/lib/i18n";
import {
  useAutoDownloadPolicy,
  useNetworkSnapshot,
} from "@/lib/use-auto-download";

const CARD_WIDTH = 236;
const IMAGE_ASPECT_RATIO = 16 / 9;

interface LinkPreviewCardProps {
  /** Normalized URL extracted from the message text. */
  url: string;
  /** Message id, used to wait until the row is actually on screen. */
  messageId: string;
  /** Maximum card width in px, derived from the bubble column. */
  maxWidth: number;
  /** Forwarded so a long press on the card still opens message actions. */
  onLongPress?: () => void;
}

function hostLabel(preview: LinkPreview): string {
  try {
    return new URL(preview.final_url || preview.url).hostname.replace(/^www\./i, "");
  } catch {
    return preview.url;
  }
}

function hostFromUrl(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, "");
  } catch {
    return rawUrl;
  }
}

function PreviewSkeleton({ width }: { width: number }) {
  const { t } = useI18n();
  return (
    <View
      style={[styles.card, { width }]}
      accessibilityLabel={t("a11y.closeLinkPreview")}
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
  onLongPress,
}: LinkPreviewCardProps) {
  const { t } = useI18n();
  const reduced = useReducedMotion();
  const inViewport = useVideoInViewport(messageId);
  const policy = useAutoDownloadPolicy();
  const network = useNetworkSnapshot();
  const autoDownload = autoDownloadAllowed(policy, network);
  const [manualLoad, setManualLoad] = useState(false);
  const allowFetch = shouldAutoLoadLinkPreview(policy, network, {
    visible: inViewport,
    manual: manualLoad,
  });
  const [preview, setPreview] = useState<LinkPreview | null>(() =>
    getCachedLinkPreview(url),
  );
  const [failed, setFailed] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [faviconFailed, setFaviconFailed] = useState(false);
  const [shareNote, setShareNote] = useState<string | null>(null);

  useEffect(() => {
    if (!allowFetch || preview || failed) return;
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
  }, [allowFetch, preview, failed, url]);

  // While the failure cooldown runs the card stays hidden; once it expires
  // (and the row is still visible), clear the flag so the preview retries.
  useEffect(() => {
    if (!failed || !inViewport) return;
    const remaining = linkPreviewFailureRemaining(url);
    if (remaining <= 0) {
      setFailed(false);
      return;
    }
    const handle = setTimeout(() => setFailed(false), remaining);
    return () => clearTimeout(handle);
  }, [failed, inViewport, url]);

  const imageSource = useMemo(
    () =>
      imageFailed || !autoDownload || !preview?.image_url
        ? null
        : linkPreviewImageSource(preview.image_url),
    [autoDownload, imageFailed, preview],
  );
  const faviconSource = useMemo(
    () =>
      faviconFailed || !autoDownload || !preview?.favicon_url
        ? null
        : linkPreviewImageSource(preview.favicon_url),
    [autoDownload, faviconFailed, preview],
  );

  const openUrl = (target: string) => {
    void Linking.openURL(target).catch(() => undefined);
  };
  const width = Math.max(80, Math.min(CARD_WIDTH, maxWidth));
  const shareLink = async (
    targetUrl: string,
    title: string,
    description?: string | null,
  ) => {
    const payload = buildLinkSharePayload({
      url: targetUrl,
      title: title === targetUrl ? "" : title,
      description,
    });
    if (!payload) return;
    try {
      await shareText(payload);
      setShareNote(null);
    } catch {
      try {
        await Clipboard.setStringAsync(targetUrl);
        setShareNote(t("share.copied"));
      } catch {
        setShareNote(t("share.failed"));
      }
    }
  };
  const shareButton = (targetUrl: string, title: string, description?: string | null) => (
    <IconButton
      icon="share"
      label={t("common.share")}
      size={15}
      color={colors.text}
      hitSlop={8}
      onPress={(event) => {
        event.stopPropagation();
        void shareLink(targetUrl, title, description);
      }}
      style={styles.shareButton}
    />
  );
  const fallbackCard = (
    host: string,
    title: string,
    onPress: () => void,
    shareUrl: string = url,
  ) => (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={350}
      accessibilityRole="link"
      accessibilityLabel={t("a11y.linkPreviewOpen", { title })}
      accessibilityHint={t("a11y.linkPreviewHint")}
      style={({ pressed }) => [
        styles.card,
        { width },
        pressed ? styles.pressed : null,
      ]}
    >
      {shareButton(shareUrl, title)}
      <View style={styles.body}>
        <View style={styles.siteRow}>
          <View style={styles.faviconFallback}>
            <AppText
              variant="micro"
              color={colors.text}
              style={styles.faviconLetter}
            >
              {host.trim().slice(0, 1).toUpperCase() || "•"}
            </AppText>
          </View>
          <AppText
            variant="micro"
            color={colors.muted}
            numberOfLines={1}
            style={styles.siteName}
          >
            {host}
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
        {shareNote ? (
          <AppText variant="micro" color={colors.muted}>
            {shareNote}
          </AppText>
        ) : null}
      </View>
    </Pressable>
  );

  if (failed) {
    if (!inViewport) return null;
    // Fetch failures must not make the link disappear; keep a compact card
    // that still opens the URL while the failure cooldown runs.
    return fallbackCard(hostFromUrl(url), url, () => openUrl(url));
  }
  if (!preview) {
    if (!inViewport) return null;
    if (!allowFetch) {
      // Data saver blocks the metadata request, but the link itself still
      // renders as a plain URL card; tapping it explicitly asks for the preview.
      return fallbackCard(hostFromUrl(url), url, () => setManualLoad(true));
    }
    return <PreviewSkeleton width={width} />;
  }

  const hasMetadata = Boolean(
    preview.title || preview.description || preview.site_name || preview.image_url,
  );
  const open = preview.final_url || preview.url;
  if (!hasMetadata) {
    if (!inViewport) return null;
    // A reachable page with no Open Graph tags still deserves a tappable card.
    return fallbackCard(hostLabel(preview), url, () => openUrl(open));
  }

  const siteName = preview.site_name ?? hostLabel(preview);
  const title = preview.title ?? siteName;
  const description =
    preview.description && preview.description !== title ? preview.description : null;

  const openLink = () => {
    openUrl(open);
  };

  return (
    <Pressable
      onPress={openLink}
      onLongPress={onLongPress}
      delayLongPress={350}
      accessibilityRole="link"
      accessibilityLabel={t("a11y.linkPreviewOpen", { title })}
      accessibilityHint={t("a11y.linkPreviewHint")}
      style={({ pressed }) => [styles.card, { width }, pressed ? styles.pressed : null]}
    >
      {shareButton(open, title, description)}
      {imageSource ? (
        <View style={styles.imageFrame}>
          <Image
            source={imageSource}
            style={styles.image}
            contentFit="cover"
            transition={reduced ? 0 : 180}
            recyclingKey={imageSource.uri}
            onError={() => setImageFailed(true)}
            accessible={false}
          />
        </View>
      ) : null}
      <View style={styles.body}>
        <View style={styles.siteRow}>
          {faviconSource ? (
            <Image
              source={faviconSource}
              style={styles.favicon}
              contentFit="cover"
              transition={0}
              recyclingKey={faviconSource.uri}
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
        {shareNote ? (
          <AppText variant="micro" color={colors.muted}>
            {shareNote}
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
  if (isInstagramReelUrl(props.url)) {
    return <InstagramReelCard key={props.url} {...props} />;
  }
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
  shareButton: {
    position: "absolute",
    right: 4,
    top: 4,
    width: 30,
    height: 30,
    zIndex: 2,
    borderRadius: 15,
    backgroundColor: "rgba(0,0,0,0.45)",
  },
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
