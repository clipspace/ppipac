/**
 * The in-app device gallery, opened from the composer instead of the system
 * picker.
 *
 * Structure follows WhatsApp's attachment picker: a full-screen dark surface,
 * `X` on the left, a centred album title that opens the album chooser, a
 * 3-column newest-first grid with numbered selection, a pink send pill in the
 * top-right header once something is picked, and the drag handle on the right
 * edge for fast timeline scrolling.
 *
 * There is no HD control: the upload path (`uploadAsset` → `api.uploadMedia`)
 * has no quality flag today, and a button that cannot change the file would
 * lie. See the batch report.
 *
 * Nothing is uploaded while browsing; the screen resolves the composer's
 * promise with the same `UploadAsset[]` the system picker returned.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { Image } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as MediaLibrary from "expo-media-library/legacy";

import { AppText } from "@/components/ui/app-text";
import { Button, IconButton, TextButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { SkeletonBlock } from "@/components/ui/skeleton";
import { GalleryAlbumsSheet } from "@/components/gallery-albums-sheet";
import { GalleryScrollRail } from "@/components/gallery-scroll-rail";
import { GalleryVideoThumb } from "@/components/gallery-video-thumb";
import {
  GALLERY_PAGE_SIZE,
  galleryItemsToUploadAssets,
  gallerySortBy,
  gridTileSize,
  indexToScrollOffset,
  mergeGalleryPage,
  pickerSendActionCopy,
  quickScrollLabel,
  resolveAccessState,
  scrollOffsetToIndex,
  selectedItems,
  selectionPosition,
  sortAlbumsByRecency,
  toGalleryItems,
  toggleSelection,
  type AccessState,
  type AlbumSummary,
  type GalleryItem,
  type GallerySelection,
} from "@/lib/media-picker";
import { takePickerResult } from "@/lib/media-picker-route";
import { useI18n } from "@/lib/i18n";
import { m3Media, m3Colors, withAlpha, createStyles, useThemeVersion, colors, layout, radius, space } from "@/lib/theme";
import type { UploadAsset } from "@/lib/types";

const COLUMNS = 3;
/** WhatsApp writes 1–2 dp between tiles; 2 keeps the selection ring legible. */
const GAP = 2;
const HEADER_HEIGHT = 58;
const ALBUM_LIMIT = 48;

export default function DeviceGalleryScreen() {
  useThemeVersion();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useI18n();
  const { width } = useWindowDimensions();
  const params = useLocalSearchParams<{ limit?: string }>();
  const limit = Math.max(1, Number.parseInt(params.limit ?? "10", 10) || 10);

  const listRef = useRef<FlashListRef<GalleryItem>>(null);
  const finished = useRef(false);
  const requestId = useRef(0);
  const itemsRef = useRef<GalleryItem[]>([]);
  const lastRowIndex = useRef(0);

  const [access, setAccess] = useState<AccessState | "checking">("checking");
  const [items, setItems] = useState<GalleryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasNext, setHasNext] = useState(false);
  const [recentCount, setRecentCount] = useState<number | undefined>(undefined);

  const [albums, setAlbums] = useState<AlbumSummary[]>([]);
  const [albumsLoading, setAlbumsLoading] = useState(false);
  const [albumsError, setAlbumsError] = useState<string | null>(null);
  const [albumsOpen, setAlbumsOpen] = useState(false);
  const [albumId, setAlbumId] = useState<string | null>(null);

  const [selection, setSelection] = useState<GallerySelection>([]);
  const [hint, setHint] = useState<string | null>(null);
  const [scrollIndex, setScrollIndex] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);

  const headerHeight = insets.top + HEADER_HEIGHT;
  const tile = gridTileSize(width, COLUMNS, GAP);
  const cell = tile + GAP;

  itemsRef.current = items;

  const albumTitle =
    albumId === null
      ? t("picker.recents")
      : (albums.find((album) => album.id === albumId)?.title ?? t("picker.album"));

  /* ---------------------------------------------------------------------- */
  /* Permission                                                              */
  /* ---------------------------------------------------------------------- */

  const readPermission = useCallback(async () => {
    try {
      const response = await MediaLibrary.getPermissionsAsync(false, ["photo", "video"]);
      setAccess(
        resolveAccessState({
          platform: Platform.OS,
          status: response.status,
          canAskAgain: response.canAskAgain,
        }),
      );
    } catch (cause) {
      setAccess("blocked");
      setError(cause instanceof Error ? cause.message : null);
    }
  }, []);

  useEffect(() => {
    void readPermission();
  }, [readPermission]);

  // The user may grant access in Settings and come back; re-read on focus.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active" && access !== "granted") void readPermission();
    });
    return () => subscription.remove();
  }, [access, readPermission]);

  async function requestAccess() {
    try {
      const response = await MediaLibrary.requestPermissionsAsync(false, [
        "photo",
        "video",
      ]);
      setAccess(
        resolveAccessState({
          platform: Platform.OS,
          status: response.status,
          canAskAgain: response.canAskAgain,
        }),
      );
    } catch (cause) {
      setAccess("blocked");
      setError(cause instanceof Error ? cause.message : null);
    }
  }

  /** Android returns `file://`; iOS returns `ph://`, which expo-image cannot read. */
  async function withPlayableUris(
    assets: MediaLibrary.Asset[],
  ): Promise<MediaLibrary.Asset[]> {
    if (Platform.OS !== "ios") return assets;
    return Promise.all(
      assets.map(async (asset) => {
        if (!asset.uri.startsWith("ph://")) return asset;
        try {
          const info = await MediaLibrary.getAssetInfoAsync(asset);
          return info.localUri ? { ...asset, uri: info.localUri } : asset;
        } catch {
          return asset;
        }
      }),
    );
  }

  /* ---------------------------------------------------------------------- */
  /* Paging                                                                  */
  /* ---------------------------------------------------------------------- */

  async function fetchPage(after: string | null) {
    const page = await MediaLibrary.getAssetsAsync({
      first: GALLERY_PAGE_SIZE,
      mediaType: ["photo", "video"],
      sortBy: gallerySortBy(),
      ...(albumId ? { album: albumId } : {}),
      ...(after ? { after } : {}),
    });
    const assets = await withPlayableUris(page.assets);
    return {
      items: toGalleryItems(assets),
      cursor: page.endCursor || null,
      hasNext: page.hasNextPage,
      totalCount: page.totalCount,
    };
  }

  // A new album (or a fresh grant) resets the grid and the selection.
  useEffect(() => {
    if (access !== "granted") return;
    const token = ++requestId.current;
    setLoading(true);
    setError(null);
    setItems([]);
    setSelection([]);
    setHint(null);
    setCursor(null);
    setHasNext(false);
    setScrollIndex(0);
    lastRowIndex.current = 0;
    void fetchPage(null)
      .then((page) => {
        if (token !== requestId.current) return;
        setItems(page.items);
        setCursor(page.cursor);
        setHasNext(page.hasNext);
        if (albumId === null) setRecentCount(page.totalCount);
      })
      .catch((cause: unknown) => {
        if (token !== requestId.current) return;
        setError(
          cause instanceof Error ? cause.message : t("media.picker.galleryReadFailed"),
        );
      })
      .finally(() => {
        if (token === requestId.current) setLoading(false);
      });
    // `fetchPage` closes over `albumId`; that is the point of the dependency.
  }, [access, albumId, reloadKey]);

  async function loadMore() {
    if (loading || loadingMore || !hasNext || !cursor) return;
    const token = requestId.current;
    setLoadingMore(true);
    try {
      const page = await fetchPage(cursor);
      if (token !== requestId.current) return;
      setItems((current) => mergeGalleryPage(current, page.items));
      setCursor(page.cursor);
      setHasNext(page.hasNext);
    } catch (cause) {
      if (token !== requestId.current) return;
      setError(cause instanceof Error ? cause.message : t("picker.moreReadFailed"));
      setHasNext(false);
    } finally {
      if (token === requestId.current) setLoadingMore(false);
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Albums                                                                  */
  /* ---------------------------------------------------------------------- */

  useEffect(() => {
    if (access !== "granted") return;
    let active = true;
    setAlbumsLoading(true);
    setAlbumsError(null);
    void MediaLibrary.getAlbumsAsync({ includeSmartAlbums: true })
      .then(async (list) => {
        // One tiny query per album gives its newest asset, which is the only
        // honest way to sort albums by recency on the legacy API. Capped so a
        // phone with hundreds of folders does not stall the chooser.
        const summaries = await Promise.all(
          list.slice(0, ALBUM_LIMIT).map(async (album): Promise<AlbumSummary> => {
            let lastAssetAt: number | undefined;
            if (album.assetCount > 0) {
              try {
                const page = await MediaLibrary.getAssetsAsync({
                  album: album.id,
                  first: 1,
                  mediaType: ["photo", "video"],
                  sortBy: gallerySortBy(),
                });
                lastAssetAt = page.assets[0]?.creationTime;
              } catch {
                lastAssetAt = undefined;
              }
            }
            return {
              id: album.id,
              title: album.title,
              assetCount: album.assetCount,
              ...(lastAssetAt ? { lastAssetAt } : {}),
            };
          }),
        );
        if (!active) return;
        setAlbums(sortAlbumsByRecency(summaries.filter((album) => album.assetCount > 0)));
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setAlbumsError(
          cause instanceof Error ? cause.message : t("picker.albumsReadFailed"),
        );
      })
      .finally(() => {
        if (active) setAlbumsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [access]);

  /* ---------------------------------------------------------------------- */
  /* Actions                                                                 */
  /* ---------------------------------------------------------------------- */

  function finish(assets: UploadAsset[]) {
    if (finished.current) return;
    finished.current = true;
    takePickerResult(assets);
    if (router.canGoBack()) router.back();
  }

  // Hardware back and the sheet's swipe both unmount without pressing X.
  useEffect(
    () => () => {
      if (!finished.current) takePickerResult(null);
    },
    [],
  );

  function pick(tile: GalleryItem) {
    if (selection.includes(tile.id)) {
      setSelection((current) => toggleSelection(current, tile.id, limit));
      setHint(null);
      return;
    }
    if (selection.length >= limit) {
      setHint(
        limit === 1
          ? t("picker.limitOne")
          : t("picker.limitOther", { limit }),
      );
      return;
    }
    setHint(null);
    setSelection((current) => toggleSelection(current, tile.id, limit));
  }

  function send() {
    const chosen = selectedItems(selection, items);
    if (chosen.length === 0) return;
    finish(galleryItemsToUploadAssets(chosen));
  }

  function close() {
    finish([]);
  }

  function pickAlbum(next: string | null) {
    setAlbumsOpen(false);
    setAlbumId(next);
  }

  function seekToIndex(index: number) {
    const offset = indexToScrollOffset({
      index,
      columns: COLUMNS,
      tileSize: tile,
      gap: GAP,
      paddingTop: 0,
    });
    listRef.current?.scrollToOffset({ offset, animated: false });
  }

  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const next = scrollOffsetToIndex({
        offset: event.nativeEvent.contentOffset.y,
        columns: COLUMNS,
        tileSize: tile,
        gap: GAP,
        paddingTop: 0,
      });
      if (next !== lastRowIndex.current) {
        lastRowIndex.current = next;
        setScrollIndex(next);
      }
    },
    [tile],
  );

  const labelForIndex = useCallback((index: number) => {
    const item = itemsRef.current[index];
    return quickScrollLabel(item?.creationTime, Date.now());
  }, []);

  const selectedCount = selection.length;
  const sendAction = pickerSendActionCopy(selectedCount);

  const renderTile = useCallback(
    ({ item }: { item: GalleryItem }) => {
      const order = selectionPosition(selection, item.id);
      const chosen = order > 0;
      return (
        <View style={{ width: cell, height: cell, padding: GAP / 2 }}>
          <Pressable
            onPress={() => pick(item)}
            onLongPress={() => pick(item)}
            delayLongPress={260}
            accessibilityRole="button"
            accessibilityState={{ selected: chosen }}
            accessibilityLabel={t("picker.tileA11y", {
              action: chosen ? t("picker.deselect") : t("picker.select"),
              kind: item.kind === "video" ? t("picker.video") : t("picker.photo"),
              date: quickScrollLabel(item.creationTime, Date.now()) || t("picker.theGallery"),
            })}
            style={({ pressed }) => [
              styles.tile,
              chosen ? styles.tileChosen : null,
              pressed ? { opacity: 0.8 } : null,
            ]}
          >
            {/* Photos decode at tile size inside expo-image; a video has no
                decodable frame, so a still is generated lazily instead. */}
            {item.kind === "video" ? (
              <GalleryVideoThumb uri={item.uri} />
            ) : (
              <Image
                source={{ uri: item.uri }}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                transition={80}
                recyclingKey={item.id}
                cachePolicy="memory-disk"
                accessibilityIgnoresInvertColors
              />
            )}
            {item.kind === "video" ? (
              <>
                <View style={styles.playGlyph} pointerEvents="none">
                  <Icon name="play" size={12} color={m3Media.ink} />
                </View>
                {item.durationLabel ? (
                  <View style={styles.durationChip} pointerEvents="none">
                    <AppText variant="micro" color={m3Media.ink}>
                      {item.durationLabel}
                    </AppText>
                  </View>
                ) : null}
              </>
            ) : null}
            {chosen ? (
              <View style={styles.orderBadge} pointerEvents="none">
                <AppText variant="micro" color={colors.accentInk}>
                  {order}
                </AppText>
              </View>
            ) : (
              <View style={styles.emptyBadge} pointerEvents="none" />
            )}
          </Pressable>
        </View>
      );
    },
    // `pick` closes over `selection`/`limit`; the tile must repaint when they move.
    [cell, selection, limit, t],
  );

  const skeleton = (
    <View style={styles.skeletonGrid}>
      {Array.from({ length: 18 }, (_, index) => (
        <SkeletonBlock
          key={index}
          style={{ width: tile, height: tile }}
          radiusValue={0}
          delay={(index % COLUMNS) * 60}
        />
      ))}
    </View>
  );

  /* ---------------------------------------------------------------------- */
  /* Render                                                                  */
  /* ---------------------------------------------------------------------- */

  return (
    <View style={styles.root}>
      <FlashList
        ref={listRef}
        data={items}
        numColumns={COLUMNS}
        keyExtractor={(item) => item.id}
        renderItem={renderTile}
        extraData={selection}
        contentContainerStyle={{
          paddingTop: headerHeight,
          paddingBottom: insets.bottom + space.xl,
        }}
        onScroll={onScroll}
        scrollEventThrottle={32}
        onEndReached={() => void loadMore()}
        onEndReachedThreshold={1.2}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={
          loading ? (
            <View style={{ paddingTop: headerHeight }}>{skeleton}</View>
          ) : access === "granted" && !error ? (
            <EmptyState
              title={
                albumId === null
                  ? t("picker.noPhotosTitle")
                  : t("picker.albumEmptyTitle")
              }
              body={
                albumId === null
                  ? t("picker.noPhotosBody")
                  : t("picker.albumEmptyBody")
              }
            />
          ) : null
        }
        ListFooterComponent={
          loadingMore ? (
            <View style={styles.footer}>
              <ActivityIndicator color={colors.muted} />
            </View>
          ) : null
        }
      />

      {/* Header floats over the grid so the tiles run edge to edge. */}
      <View
        style={[styles.header, { paddingTop: insets.top, height: headerHeight }]}
        pointerEvents="box-none"
      >
        <View style={styles.headerSide}>
          <IconButton
            icon="close"
            label={t("picker.closeGallery")}
            onPress={close}
          />
        </View>
        <Pressable
          onPress={() => setAlbumsOpen(true)}
          disabled={access !== "granted"}
          accessibilityRole="button"
          accessibilityLabel={t("picker.albumA11y", { album: albumTitle })}
          style={({ pressed }) => [
            styles.titleButton,
            pressed ? { opacity: 0.7 } : null,
          ]}
        >
          <AppText variant="section" numberOfLines={1}>
            {albumTitle}
          </AppText>
          <Icon name="chevronDown" size={16} color={colors.text} />
        </Pressable>
        <View style={[styles.headerSide, styles.headerSideEnd]}>
          {access === "granted" && sendAction.canSend ? (
            <Pressable
              onPress={send}
              accessibilityRole="button"
              accessibilityLabel={sendAction.accessibilityLabel}
              style={({ pressed }) => [
                styles.sendButton,
                pressed ? { opacity: 0.85 } : null,
              ]}
            >
              <Icon name="arrowUp" size={17} color={colors.accentInk} />
              <AppText
                variant="button"
                color={colors.accentInk}
                numberOfLines={1}
                style={styles.sendLabel}
              >
                {sendAction.label}
              </AppText>
            </Pressable>
          ) : null}
        </View>
      </View>

      {hint && access === "granted" ? (
        <View style={[styles.hint, { top: headerHeight + 6 }]} pointerEvents="none">
          <Notice tone="warn">{hint}</Notice>
        </View>
      ) : null}

      {error ? (
        <View style={[styles.errorBar, { top: headerHeight + 6 }]} pointerEvents="box-none">
          <Notice
            tone="danger"
            action={
              <TextButton
                onPress={() => setReloadKey((key) => key + 1)}
                color={colors.text}
              >
                {t("common.retry")}
              </TextButton>
            }
          >
            {error}
          </Notice>
        </View>
      ) : null}

      {access === "checking" ? (
        <View
          style={[styles.stateLayer, { paddingTop: headerHeight }]}
          pointerEvents="box-none"
        >
          {skeleton}
        </View>
      ) : null}

      {access === "request" || access === "blocked" || access === "unsupported" ? (
        <View
          style={[styles.stateLayer, { paddingTop: headerHeight }]}
          pointerEvents="box-none"
        >
          <EmptyState
            title={
              access === "unsupported"
                ? t("picker.unsupportedTitle")
                : access === "blocked"
                  ? t("picker.blockedTitle")
                  : t("picker.requestTitle")
            }
            body={
              access === "unsupported"
                ? t("picker.unsupportedBody")
                : access === "blocked"
                  ? t("picker.blockedBody")
                  : t("picker.requestBody")
            }
            action={
              access === "blocked" ? (
                <Button variant="signal" onPress={() => void Linking.openSettings()}>
                  {t("picker.openSettings")}
                </Button>
              ) : access === "request" ? (
                <Button variant="signal" onPress={() => void requestAccess()}>
                  {t("picker.allowAccess")}
                </Button>
              ) : null
            }
          />
          <View style={styles.stateActions}>
            <TextButton onPress={close} color={colors.muted}>
              {t("picker.notNow")}
            </TextButton>
          </View>
        </View>
      ) : null}

      {access === "granted" && items.length > 0 ? (
        <GalleryScrollRail
          style={{
            position: "absolute",
            right: 0,
            top: headerHeight + 8,
            bottom: insets.bottom + space.lg,
          }}
          itemCount={items.length}
          currentIndex={scrollIndex}
          labelFor={labelForIndex}
          onSeek={seekToIndex}
        />
      ) : null}

      <GalleryAlbumsSheet
        visible={albumsOpen}
        albums={albums}
        loading={albumsLoading}
        error={albumsError}
        selectedAlbumId={albumId}
        {...(recentCount !== undefined ? { recentCount } : {})}
        onClose={() => setAlbumsOpen(false)}
        onPick={pickAlbum}
      />
    </View>
  );
}

const styles = createStyles(() => ({
  root: { flex: 1, backgroundColor: colors.sunk },
  header: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "flex-end",
    paddingHorizontal: 8,
    paddingBottom: 6,
    gap: 4,
    backgroundColor: colors.sunk,
  },
  headerSide: { minWidth: layout.touch, height: layout.touch, justifyContent: "center" },
  headerSideEnd: { alignItems: "flex-end" },
  sendButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs,
    minHeight: layout.touch,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  sendLabel: { flexShrink: 1 },
  titleButton: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    height: 44,
  },
  tile: {
    flex: 1,
    backgroundColor: colors.raised,
    overflow: "hidden",
  },
  tileChosen: {
    borderWidth: 3,
    borderColor: colors.accent,
  },
  orderBadge: {
    position: "absolute",
    top: 5,
    right: 5,
    minWidth: 22,
    height: 22,
    paddingHorizontal: 5,
    borderRadius: radius.small,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.accent,
  },
  emptyBadge: {
    position: "absolute",
    top: 6,
    right: 6,
    width: 19,
    height: 19,
    borderRadius: radius.small,
    borderWidth: 1.5,
    borderColor: withAlpha(m3Media.ink, 0.75),
    backgroundColor: withAlpha(m3Media.scrim, 0.25),
  },
  playGlyph: {
    position: "absolute",
    top: 5,
    left: 5,
    width: 22,
    height: 22,
    borderRadius: radius.small,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: withAlpha(m3Media.scrim, 0.42),
  },
  durationChip: {
    position: "absolute",
    left: 4,
    bottom: 4,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: withAlpha(m3Media.scrim, 0.55),
  },
  hint: { position: "absolute", left: 12, right: 12 },
  errorBar: { position: "absolute", left: 12, right: 12 },
  footer: { paddingVertical: 18, alignItems: "center" },
  skeletonGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: GAP,
  },
  stateLayer: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  stateActions: { paddingLeft: 28, paddingTop: 4 },
}));
