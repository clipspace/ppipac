/**
 * The Media tab inside chat info.
 *
 * Filter chips show whole-chat counts for all seven categories while the list
 * below renders one page of the selected kind. Photos, videos and stickers
 * hand off to the chat's own jump-to-message path; links open in the browser;
 * files and audio download and go through the existing share/player actions.
 */

import { useRef, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Image } from "expo-image";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useReducedMotion } from "react-native-reanimated";
import type {
  ChatMediaFilter,
  ChatMediaItem,
  ChatMediaItemKind,
} from "@ppipac/contracts";

import { api, describeError } from "@/lib/api";
import {
  EMPTY_CONTACT_DIRECTORY,
  senderDisplayName,
  type ContactDirectory,
} from "@/lib/contact-names";
import {
  CHAT_MEDIA_FILTERS,
  EMPTY_CHAT_MEDIA_COUNTS,
  chatMediaAsMediaRef,
  chatMediaEmptyCopy,
  linkHost,
} from "@/lib/chat-media";
import {
  downloadMedia,
  imageSource,
  playMediaFile,
  shareFile,
} from "@/lib/media";
import {
  formatBytes,
  formatDuration,
  formatFullTimestamp,
} from "@/lib/format";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import { queryKeys } from "@/lib/query";
import {
  useAutoDownloadPolicy,
  useNetworkSnapshot,
} from "@/lib/use-auto-download";
import { shouldAutoLoadChatMedia } from "@/lib/data-saver";
import { colors, fonts, radius } from "@/lib/theme";
import { SlowFileNote } from "./media-wait";
import { AppText } from "./ui/app-text";
import { TextButton } from "./ui/button";
import { EmptyState } from "./ui/empty-state";
import { Icon, type IconName } from "./ui/icons";
import { Notice } from "./ui/notice";
import { SkeletonBlock } from "./ui/skeleton";

const PAGE_SIZE = 60;

function kindIcon(kind: ChatMediaItemKind): IconName {
  switch (kind) {
    case "video":
      return "video";
    case "sticker":
      return "sticker";
    case "link":
      return "link";
    case "file":
      return "document";
    case "audio":
      return "audio";
    default:
      return "image";
  }
}

function kindLabel(
  kind: ChatMediaItemKind,
  t: (key: TranslationKey) => string,
): string {
  switch (kind) {
    case "video":
      return t("media.kind.video");
    case "sticker":
      return t("media.kind.sticker");
    case "link":
      return t("media.kind.link");
    case "file":
      return t("media.kind.file");
    case "audio":
      return t("media.kind.audio");
    default:
      return t("media.kind.photo");
  }
}

function itemKey(item: ChatMediaItem): string {
  return `${item.message_id}:${item.kind}:${item.media_id ?? item.url ?? ""}`;
}

function itemTitle(
  item: ChatMediaItem,
  t: (key: TranslationKey) => string,
): string {
  if (item.kind === "link") {
    return (
      item.label ||
      (item.url ? linkHost(item.url) : t("media.kind.link"))
    );
  }
  if (item.kind === "file") return item.file_name || t("media.kind.file");
  if (item.kind === "audio") return item.file_name || t("media.kind.audio");
  const caption = item.text?.trim();
  return caption || kindLabel(item.kind, t);
}

function itemDetail(
  item: ChatMediaItem,
  t: (key: TranslationKey) => string,
): string {
  if (item.kind === "link") return item.text?.trim() || item.url || "";
  if (item.kind === "file") {
    return [formatBytes(item.size_bytes ?? 0), item.mime_type]
      .filter(Boolean)
      .join(" · ");
  }
  if (item.kind === "audio") {
    return [
      formatDuration(item.duration_ms),
      formatBytes(item.size_bytes ?? 0),
      item.mime_type,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  const parts: string[] = [];
  if (item.text?.trim()) parts.push(kindLabel(item.kind, t));
  if (item.kind === "video" && item.duration_ms) {
    parts.push(formatDuration(item.duration_ms));
  }
  return parts.join(" · ");
}

function itemMeta(
  item: ChatMediaItem,
  directory: Pick<ContactDirectory, "nameFor" | "phoneFor">,
): string {
  const sender =
    senderDisplayName(item.sender_id, item.sender_name, directory) ?? "";
  return [sender, formatFullTimestamp(item.timestamp)]
    .filter(Boolean)
    .join(" · ");
}

function MediaThumb({
  item,
  reduced,
}: {
  item: ChatMediaItem;
  reduced: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const policy = useAutoDownloadPolicy();
  const network = useNetworkSnapshot();
  const autoDownload = shouldAutoLoadChatMedia(policy, network);
  const canShowImage =
    !failed &&
    autoDownload &&
    Platform.OS !== "web" &&
    Boolean(item.media_id) &&
    item.thumbnail_available &&
    (item.kind === "photo" ||
      item.kind === "video" ||
      item.kind === "sticker");
  return (
    <View
      style={[
        styles.thumb,
        item.kind === "sticker" ? styles.thumbSticker : null,
      ]}
    >
      {canShowImage && item.media_id ? (
        <Image
          source={imageSource(item.media_id, { thumbnail: true })}
          style={styles.thumbImage}
          contentFit={item.kind === "sticker" ? "contain" : "cover"}
          transition={reduced ? 0 : 120}
          cachePolicy="memory-disk"
          recyclingKey={`${item.media_id}:thumb`}
          onError={() => setFailed(true)}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <Icon name={kindIcon(item.kind)} size={24} color={colors.mutedStrong} />
      )}
      {item.kind === "video" ? (
        <View style={styles.playBadge} pointerEvents="none">
          <Icon name="play" size={13} color={colors.text} />
        </View>
      ) : null}
    </View>
  );
}

export function ChatMediaTab({
  chatId,
  onOpenMessage,
  contactDirectory = EMPTY_CONTACT_DIRECTORY,
}: {
  chatId: string;
  onOpenMessage: (messageId: string) => void;
  /** Merged contact/participant lookup for sender labels. */
  contactDirectory?: ContactDirectory;
}) {
  const { t } = useI18n();
  const [filter, setFilter] = useState<ChatMediaFilter>("all");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  /** The file whose download failed, for "try again". */
  const [failedItem, setFailedItem] = useState<ChatMediaItem | null>(null);
  const reduced = useReducedMotion() ?? false;

  const query = useInfiniteQuery({
    queryKey: [...queryKeys.chatMedia(chatId), filter],
    queryFn: ({ pageParam }) =>
      api.chatMedia(chatId, {
        kind: filter,
        before: pageParam ?? null,
        limit: PAGE_SIZE,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) =>
      lastPage.has_more && lastPage.next_cursor ? lastPage.next_cursor : undefined,
    enabled: Boolean(chatId),
    staleTime: 60_000,
  });

  const lastCounts = useRef(EMPTY_CHAT_MEDIA_COUNTS);
  const pageCounts = query.data?.pages[0]?.counts;
  if (pageCounts) lastCounts.current = pageCounts;
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  const counts = pageCounts ?? lastCounts.current;
  const empty = chatMediaEmptyCopy(filter, t);
  const status =
    query.error &&
    typeof query.error === "object" &&
    "status" in query.error
      ? (query.error as { status?: unknown }).status
      : undefined;
  // Only 405/501 mean an older server without the route; a 404 can be a
  // deleted/left chat and must show the real server error.
  const unsupported = query.isError && (status === 405 || status === 501);

  async function openItem(item: ChatMediaItem) {
    setActionError(null);
    setFailedItem(null);
    if (item.kind === "link") {
      if (!item.url) return;
      try {
        await Linking.openURL(item.url);
      } catch {
        setActionError(t("media.linkOpenFailed"));
      }
      return;
    }
    if (item.kind === "photo" || item.kind === "video" || item.kind === "sticker") {
      onOpenMessage(item.message_id);
      return;
    }
    const media = chatMediaAsMediaRef(item);
    if (!media) {
      setActionError(t("media.fileUnavailable"));
      return;
    }
    if (busyKey !== null) return;
    const key = itemKey(item);
    setBusyKey(key);
    try {
      const uri = await downloadMedia(media);
      if (item.kind === "audio") {
        await playMediaFile(uri, {
          mimeType: media.mime_type,
          dialogTitle: t("media.openAudio"),
        });
      } else {
        await shareFile(uri, {
          dialogTitle: t("media.shareKind", {
            kind: media.file_name ?? t("media.fileFallback"),
          }),
          mimeType: media.mime_type,
        });
      }
    } catch (cause) {
      setActionError(
        cause instanceof Error && cause.message
          ? cause.message
          : item.kind === "audio"
            ? t("media.audioOpenFailed")
            : t("media.fileOpenFailed"),
      );
      setFailedItem(item);
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <View style={styles.wrap}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
        accessibilityRole="tablist"
      >
        {CHAT_MEDIA_FILTERS.map((entry) => {
          const active = filter === entry.id;
          const count = counts[entry.id] ?? 0;
          return (
            <Pressable
              key={entry.id}
              onPress={() => {
                setActionError(null);
                setFilter(entry.id);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={
                count === 1
                  ? t("media.chipLabelOne", {
                      label: t(entry.labelKey),
                    })
                  : t("media.chipLabelOther", {
                      label: t(entry.labelKey),
                      count,
                    })
              }
              style={({ pressed }) => [
                styles.chip,
                active ? styles.chipActive : null,
                pressed ? { opacity: 0.75 } : null,
              ]}
            >
              <AppText
                variant="micro"
                color={active ? colors.paper : colors.text}
                style={active ? styles.chipLabelActive : styles.chipLabel}
              >
                {t(entry.labelKey)}
              </AppText>
              <View
                style={[
                  styles.countPill,
                  active ? styles.countPillActive : null,
                ]}
              >
                <AppText
                  variant="micro"
                  color={active ? colors.paper : colors.mutedStrong}
                  style={styles.countText}
                >
                  {count}
                </AppText>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>

      {actionError ? (
        <Notice
          tone="danger"
          action={
            failedItem ? (
              <TextButton onPress={() => void openItem(failedItem)}>
                {t("common.tryAgain")}
              </TextButton>
            ) : undefined
          }
        >
          {actionError}
        </Notice>
      ) : null}
      {busyKey !== null ? <SlowFileNote key={busyKey} /> : null}

      {query.isError ? (
        <Notice
          tone={unsupported ? "plain" : "danger"}
          action={
            unsupported ? undefined : (
              <TextButton onPress={() => void query.refetch()}>
                {t("media.retry")}
              </TextButton>
            )
          }
        >
          {unsupported
            ? t("media.tabUnsupported")
            : describeError(query.error)}
        </Notice>
      ) : null}

      {query.isLoading ? (
        <View style={styles.skeletons}>
          {[0, 1, 2, 3].map((index) => (
            <View key={index} style={styles.skeletonRow}>
              <SkeletonBlock
                style={styles.skeletonThumb}
                radiusValue={radius.control}
                delay={index * 60}
              />
              <View style={styles.skeletonBody}>
                <SkeletonBlock
                  style={styles.skeletonLine}
                  delay={index * 60}
                />
                <SkeletonBlock
                  style={styles.skeletonLineShort}
                  delay={index * 60 + 30}
                />
              </View>
            </View>
          ))}
        </View>
      ) : null}

      {!query.isLoading && !query.isError && items.length === 0 ? (
        <EmptyState title={empty.title} body={empty.body} />
      ) : null}

      {items.length > 0 ? (
        <View style={styles.list}>
          {items.map((item) => {
            const key = itemKey(item);
            const busy = busyKey === key;
            const title = itemTitle(item, t);
            const detail = itemDetail(item, t);
            const meta = itemMeta(item, contactDirectory);
            const actionHint =
              item.kind === "link"
                ? t("media.hint.openBrowser")
                : item.kind === "photo" ||
                    item.kind === "video" ||
                    item.kind === "sticker"
                  ? t("media.hint.showInChat")
                  : item.kind === "audio"
                    ? t("media.hint.downloadOpenAudio")
                    : t("media.hint.downloadShareFile");
            return (
              <Pressable
                key={key}
                onPress={() => void openItem(item)}
                disabled={busyKey !== null}
                accessibilityRole="button"
                accessibilityLabel={`${title}. ${detail}. ${meta}`}
                accessibilityHint={actionHint}
                accessibilityState={{ disabled: busyKey !== null }}
                style={({ pressed }) => [
                  styles.row,
                  pressed ? { backgroundColor: colors.wash } : null,
                  busyKey !== null && !busy ? styles.rowDisabled : null,
                ]}
              >
                <MediaThumb item={item} reduced={reduced} />
                <View style={styles.body}>
                  <AppText
                    variant="body"
                    color={colors.text}
                    numberOfLines={2}
                    style={styles.title}
                  >
                    {title}
                  </AppText>
                  {detail ? (
                    <AppText
                      variant="micro"
                      color={colors.mutedStrong}
                      numberOfLines={item.kind === "link" ? 2 : 1}
                    >
                      {detail}
                    </AppText>
                  ) : null}
                  <AppText variant="micro" color={colors.muted} numberOfLines={1}>
                    {meta}
                  </AppText>
                </View>
                {busy ? (
                  <ActivityIndicator size="small" color={colors.muted} />
                ) : (
                  <Icon
                    name={
                      item.kind === "file"
                        ? "download"
                        : item.kind === "audio"
                          ? "play"
                          : item.kind === "link"
                            ? "chevronRight"
                            : "chevronRight"
                    }
                    size={18}
                    color={colors.muted}
                  />
                )}
              </Pressable>
            );
          })}

          {query.hasNextPage ? (
            <View style={styles.more}>
              <TextButton
                onPress={() => void query.fetchNextPage()}
                disabled={query.isFetchingNextPage}
                color={colors.ink}
              >
                {query.isFetchingNextPage
                  ? t("media.loading")
                  : t("media.loadMore")}
              </TextButton>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 12 },
  chips: { gap: 8, paddingRight: 8, paddingBottom: 2 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    backgroundColor: colors.raised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.ruleStrong,
  },
  chipActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  chipLabel: { fontFamily: fonts.uiMedium },
  chipLabelActive: { fontFamily: fonts.uiMedium },
  countPill: {
    minWidth: 18,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: radius.pill,
    backgroundColor: colors.sunk,
    alignItems: "center",
  },
  countPillActive: { backgroundColor: "rgba(0, 0, 0, 0.18)" },
  countText: { fontFamily: fonts.uiMedium },
  list: { gap: 2 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 7,
    paddingHorizontal: 6,
    marginHorizontal: -6,
    borderRadius: radius.card,
    minHeight: 72,
  },
  rowDisabled: { opacity: 0.55 },
  thumb: {
    width: 56,
    height: 56,
    borderRadius: radius.control,
    backgroundColor: colors.raised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.rule,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  thumbSticker: { backgroundColor: colors.sunk },
  thumbImage: { width: "100%", height: "100%" },
  playBadge: {
    position: "absolute",
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0, 0, 0, 0.5)",
  },
  body: { flex: 1, minWidth: 0, gap: 1 },
  title: { fontFamily: fonts.uiMedium },
  more: { paddingTop: 8, alignItems: "center" },
  skeletons: { gap: 8 },
  skeletonRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 4,
  },
  skeletonThumb: { width: 56, height: 56 },
  skeletonBody: { flex: 1, gap: 6 },
  skeletonLine: { height: 12, width: "68%" },
  skeletonLineShort: { height: 10, width: "42%" },
});
