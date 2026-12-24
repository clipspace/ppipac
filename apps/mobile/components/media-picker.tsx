//Co-created by ai DeepSeek V4.1 Flash 1017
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
} from "react-native";
import { Image } from "expo-image";
import { useQuery } from "@tanstack/react-query";
import * as MediaLibrary from "expo-media-library/legacy";
import type { MediaRef } from "@ppipac/contracts";

import { api } from "@/lib/api";
import { imageSource, uploadAsset } from "@/lib/media";
import {
  GALLERY_PAGE_SIZE,
  galleryItemsToUploadAssets,
  gallerySortBy,
  resolveAccessState,
  selectedItems,
  selectionActionCopy,
  selectionPosition,
  toGalleryItems,
  toggleSelection,
  type AccessState,
  type GalleryItem,
  type GallerySelection,
} from "@/lib/media-picker";
import { useI18n } from "@/lib/i18n";
import { m3Media, m3Colors, withAlpha, createStyles, useThemeVersion, colors, fonts, layout, radius, space } from "@/lib/theme";
import { GalleryVideoThumb } from "./gallery-video-thumb";
import { AppText } from "./ui/app-text";
import { TextButton } from "./ui/button";
import { Icon } from "./ui/icons";
import { Notice } from "./ui/notice";
import { Sheet } from "./ui/sheet";

const MAX_TILES = 90;
const GAP = 4;
const COLUMNS = 3;

type PickerSource = "phone" | "ppipac";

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

/**
 * One place for every photo a message can carry.
 *
 * The phone's own gallery opens first; the camera is one tap away and
 * ppipac's gallery stays reachable as a second tab, so a picture received in
 * one chat can be forwarded without saving it to the device first. Selection
 * stays local until "Add", which keeps a stray tap from sending anything on
 * its own.
 */
export function MediaPicker({
  visible,
  limit,
  convertImagesToJpeg = false,
  onClose,
  onAdd,
  onCamera,
  onPhone,
}: {
  visible: boolean;
  /** How many more photos the composer can take. */
  limit: number;
  /** Convert non-JPEG phone photos for a JPEG-only target (Instagram private API). */
  convertImagesToJpeg?: boolean;
  onClose: () => void;
  onAdd: (media: MediaRef[]) => void;
  onCamera: () => void;
  onPhone: () => void;
}) {
  useThemeVersion();
  const { t } = useI18n();
  const { width } = useWindowDimensions();
  const [source, setSource] = useState<PickerSource>("phone");
  const [selected, setSelected] = useState<MediaRef[]>([]);
  const [phoneSelection, setPhoneSelection] = useState<GallerySelection>([]);
  const [phoneItems, setPhoneItems] = useState<GalleryItem[]>([]);
  const [access, setAccess] = useState<AccessState | "checking">("checking");
  const [phoneLoading, setPhoneLoading] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const fetchToken = useRef(0);
  /** Already uploaded assets survive a retry of the same picker session. */
  const uploadedRef = useRef(new Map<string, MediaRef>());

  const gallery = useQuery({
    queryKey: ["media-gallery"],
    queryFn: () => api.listGallery(MAX_TILES),
    enabled: visible && source === "ppipac",
    staleTime: 15_000,
  });
  const media = gallery.data ?? [];
  const tile = Math.max(
    56,
    Math.floor((width - layout.screenPadding * 2 - GAP * (COLUMNS - 1)) / COLUMNS),
  );

  const readPermission = useCallback(async () => {
    if (Platform.OS === "web") {
      setAccess("unsupported");
      return;
    }
    try {
      const response = await MediaLibrary.getPermissionsAsync(false, [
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
      setPhoneError(
        cause instanceof Error
          ? cause.message
          : t("media.picker.accessCheckFailed"),
      );
    }
  }, [t]);

  useEffect(() => {
    if (!visible) return;
    uploadedRef.current.clear();
    setSelected([]);
    setPhoneSelection([]);
    setPhoneItems([]);
    setSource("phone");
    setUploadError(null);
    setPhoneError(null);
    void readPermission();
  }, [visible, readPermission]);

  // The user may grant access in Settings and come back; re-read on focus.
  useEffect(() => {
    if (!visible || access === "granted" || source !== "phone") return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void readPermission();
    });
    return () => subscription.remove();
  }, [visible, access, source, readPermission]);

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
      setPhoneError(
        cause instanceof Error
          ? cause.message
          : t("media.picker.accessRequestFailed"),
      );
    }
  }

  useEffect(() => {
    if (!visible || source !== "phone" || access !== "granted") return;
    const token = ++fetchToken.current;
    setPhoneLoading(true);
    setPhoneError(null);
    setPhoneItems([]);
    setPhoneSelection([]);
    void (async () => {
      try {
        const page = await MediaLibrary.getAssetsAsync({
          first: GALLERY_PAGE_SIZE,
          mediaType: ["photo", "video"],
          sortBy: gallerySortBy(),
        });
        const assets = await withPlayableUris(page.assets);
        if (token !== fetchToken.current) return;
        setPhoneItems(toGalleryItems(assets));
      } catch (cause) {
        if (token !== fetchToken.current) return;
        setPhoneError(
          cause instanceof Error
            ? cause.message
            : t("media.picker.galleryReadFailed"),
        );
      } finally {
        if (token === fetchToken.current) setPhoneLoading(false);
      }
    })();
  }, [visible, source, access, reloadKey, t]);

  function toggle(item: MediaRef) {
    setSelected((current) => {
      if (current.some((entry) => entry.id === item.id)) {
        return current.filter((entry) => entry.id !== item.id);
      }
      if (current.length >= limit) return current;
      return [...current, item];
    });
    setUploadError(null);
  }

  function togglePhone(item: GalleryItem) {
    setPhoneSelection((current) => toggleSelection(current, item.id, limit));
    setUploadError(null);
  }

  function clearSelection() {
    if (uploading) return;
    if (source === "phone") setPhoneSelection([]);
    else setSelected([]);
    setUploadError(null);
  }

  async function commit() {
    if (uploading) return;
    if (source === "ppipac") {
      if (selected.length === 0) return;
      onAdd(selected);
      setSelected([]);
      onClose();
      return;
    }
    const chosen = selectedItems(phoneSelection, phoneItems);
    if (chosen.length === 0) return;
    setUploading(true);
    setUploadError(null);
    try {
      const uploaded: MediaRef[] = [];
      for (const asset of galleryItemsToUploadAssets(chosen)) {
        const prior = uploadedRef.current.get(asset.uri);
        if (prior) {
          uploaded.push(prior);
          continue;
        }
        const result = await uploadAsset(asset, { convertImagesToJpeg });
        uploadedRef.current.set(asset.uri, result);
        uploaded.push(result);
      }
      onAdd(uploaded);
      uploadedRef.current.clear();
      setPhoneSelection([]);
      onClose();
    } catch (cause) {
      setUploadError(
        cause instanceof Error && cause.message
          ? cause.message
          : t("media.picker.uploadFailed"),
      );
    } finally {
      setUploading(false);
    }
  }

  function retryPhone() {
    setPhoneError(null);
    if (access === "granted") setReloadKey((key) => key + 1);
    else void readPermission();
  }

  const subtitle =
    limit <= 0
      ? t("media.picker.limitReached")
      : limit === 1
        ? t("media.picker.moreOne", { count: limit })
        : t("media.picker.moreOther", { count: limit });
  const selectedCount = source === "phone" ? phoneSelection.length : selected.length;
  const listCount = source === "phone" ? phoneItems.length : media.length;
  const awaitingAccess = source === "phone" && access === "checking";
  const loadingPhone = source === "phone" && access === "granted" && phoneLoading;
  const selectionAction = selectionActionCopy({ count: selectedCount, uploading });
  const action = {
    ...selectionAction,
    status: uploading
      ? t("media.picker.statusUploading")
      : selectedCount === 0
        ? t("media.picker.statusPick")
        : t("media.picker.statusSelected", { count: selectedCount }),
    action:
      selectedCount === 1
        ? t("media.picker.actionAddOne")
        : selectedCount > 1
          ? t("media.picker.actionAddOther", { count: selectedCount })
          : t("media.picker.actionAdd"),
    accessibilityLabel: uploading
      ? selectedCount > 0
        ? selectedCount === 1
          ? t("media.picker.a11yUploadingOne", { count: selectedCount })
          : t("media.picker.a11yUploadingOther", { count: selectedCount })
        : t("media.picker.a11yUploading")
      : selectedCount === 0
        ? t("media.picker.a11yPick")
        : selectedCount === 1
          ? t("media.picker.a11yAddOne", { count: selectedCount })
          : t("media.picker.a11yAddOther", { count: selectedCount }),
  };

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      maxHeightRatio={0.93}
      header={
        <View style={styles.pinnedHeader}>
          <View style={styles.actionBar}>
            <AppText
              variant="micro"
              color={selectedCount > 0 ? colors.text : colors.mutedStrong}
              style={styles.actionStatus}
              numberOfLines={2}
              accessibilityLiveRegion="polite"
            >
              {action.status}
            </AppText>
            <View style={styles.actionButtons}>
              {action.canClear ? (
                <Pressable
                  onPress={clearSelection}
                  accessibilityRole="button"
                  accessibilityLabel={t("media.picker.clearA11y")}
                  hitSlop={8}
                  style={({ pressed }) => [
                    styles.clear,
                    pressed ? { opacity: 0.7 } : null,
                  ]}
                >
                  <AppText
                    variant="micro"
                    color={colors.mutedStrong}
                    style={styles.clearText}
                  >
                    {t("media.picker.clear")}
                  </AppText>
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => void commit()}
                disabled={!action.canCommit}
                accessibilityRole="button"
                accessibilityLabel={action.accessibilityLabel}
                accessibilityState={{
                  disabled: !action.canCommit,
                  busy: uploading,
                }}
                style={({ pressed }) => [
                  styles.add,
                  !action.canCommit ? styles.addDisabled : null,
                  pressed ? { opacity: 0.85 } : null,
                ]}
              >
                {uploading ? (
                  <ActivityIndicator color={colors.accentInk} size="small" />
                ) : (
                  <AppText
                    variant="button"
                    color={colors.accentInk}
                    numberOfLines={1}
                    style={styles.addText}
                  >
                    {action.action}
                  </AppText>
                )}
              </Pressable>
            </View>
          </View>
          {uploadError ? <Notice tone="danger">{uploadError}</Notice> : null}
        </View>
      }
    >
      <View style={styles.heading}>
        <AppText variant="title">{t("media.picker.title")}</AppText>
        <AppText variant="micro">{subtitle}</AppText>
      </View>

      <View style={styles.sources}>
        <View style={styles.segment}>
          <Pressable
            onPress={() => setSource("phone")}
            accessibilityRole="button"
            accessibilityState={{ selected: source === "phone" }}
            style={[
              styles.segmentItem,
              source === "phone" ? styles.segmentActive : null,
            ]}
          >
            <AppText
              variant="micro"
              color={source === "phone" ? colors.ink : colors.mutedStrong}
              style={styles.segmentText}
            >
              {t("media.picker.phoneGallery")}
            </AppText>
          </Pressable>
          <Pressable
            onPress={() => setSource("ppipac")}
            accessibilityRole="button"
            accessibilityState={{ selected: source === "ppipac" }}
            style={[
              styles.segmentItem,
              source === "ppipac" ? styles.segmentActive : null,
            ]}
          >
            <AppText
              variant="micro"
              color={source === "ppipac" ? colors.ink : colors.mutedStrong}
              style={styles.segmentText}
            >
              {t("media.picker.inPpipacTab")}
            </AppText>
          </Pressable>
        </View>
        <Pressable
          onPress={onCamera}
          disabled={limit <= 0}
          accessibilityRole="button"
          accessibilityLabel={t("media.picker.cameraA11y")}
          style={({ pressed }) => [
            styles.camera,
            limit <= 0 ? styles.sourceDisabled : null,
            pressed ? { opacity: 0.7 } : null,
          ]}
        >
          <Icon name="camera" size={19} color={colors.accent} />
        </Pressable>
      </View>

      <View style={styles.listHeading}>
        <AppText variant="micro" color={colors.mutedStrong}>
          {source === "phone"
            ? t("media.picker.onThisPhone")
            : t("media.picker.inPpipac")}
        </AppText>
        {listCount > 0 ? (
          <AppText variant="micro">
            {listCount === 1
              ? t("media.picker.photoCountOne", { count: listCount })
              : t("media.picker.photoCountOther", { count: listCount })}
          </AppText>
        ) : null}
      </View>

      {source === "ppipac" && gallery.isError ? (
        <Notice
          tone="danger"
          action={
            <TextButton onPress={() => void gallery.refetch()} color={colors.ink}>
              {t("media.retry")}
            </TextButton>
          }
        >
          {gallery.error instanceof Error
            ? gallery.error.message
            : t("media.picker.galleryLoadFailed")}
        </Notice>
      ) : null}

      {(source === "ppipac" && gallery.isLoading) || awaitingAccess || loadingPhone ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.moss} />
        </View>
      ) : null}

      {source === "phone" && phoneError ? (
        <Notice
          tone="danger"
          action={
            <TextButton onPress={retryPhone} color={colors.ink}>
              {t("media.retry")}
            </TextButton>
          }
        >
          {phoneError}
        </Notice>
      ) : null}

      {source === "phone" && access === "request" ? (
        <View style={styles.center}>
          <AppText variant="meta" style={styles.centerText}>
            {t("media.picker.permissionNeeded")}
          </AppText>
          <Pressable
            onPress={() => void requestAccess()}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.allow,
              pressed ? { opacity: 0.85 } : null,
            ]}
          >
            <AppText variant="button" color={colors.accentInk}>
              {t("media.picker.allowAccess")}
            </AppText>
          </Pressable>
        </View>
      ) : null}

      {source === "phone" && access === "blocked" ? (
        <View style={styles.center}>
          <AppText variant="meta" style={styles.centerText}>
            {t("media.picker.permissionOff")}
          </AppText>
          <Pressable
            onPress={() => void Linking.openSettings()}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.allow,
              pressed ? { opacity: 0.85 } : null,
            ]}
          >
            <AppText variant="button" color={colors.accentInk}>
              {t("media.picker.openSettings")}
            </AppText>
          </Pressable>
        </View>
      ) : null}

      {source === "phone" && access === "unsupported" ? (
        <View style={styles.center}>
          <AppText variant="meta" style={styles.centerText}>
            {t("media.picker.unsupportedBody")}
          </AppText>
          <Pressable
            onPress={onPhone}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.allow,
              pressed ? { opacity: 0.85 } : null,
            ]}
          >
            <AppText variant="button" color={colors.accentInk}>
              {t("media.picker.chooseFromFiles")}
            </AppText>
          </Pressable>
        </View>
      ) : null}

      {source === "ppipac" &&
      !gallery.isLoading &&
      !gallery.isError &&
      media.length === 0 ? (
        <View style={styles.center}>
          <AppText variant="meta" style={styles.centerText}>
            {t("media.picker.emptyGallery")}
          </AppText>
        </View>
      ) : null}

      {source === "phone" &&
      access === "granted" &&
      !phoneLoading &&
      !phoneError &&
      phoneItems.length === 0 ? (
        <View style={styles.center}>
          <AppText variant="meta" style={styles.centerText}>
            {t("media.picker.emptyPhone")}
          </AppText>
        </View>
      ) : null}

      {source === "ppipac" ? (
        <View style={styles.grid}>
          {media.map((item) => {
            const order = selected.findIndex((entry) => entry.id === item.id);
            const chosen = order >= 0;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityState={{ selected: chosen }}
                accessibilityLabel={
                  chosen
                    ? t("media.picker.removeItem", {
                        name: item.file_name ?? t("media.picker.photo"),
                      })
                    : t("media.picker.selectItem", {
                        name: item.file_name ?? t("media.picker.photo"),
                      })
                }
                onPress={() => toggle(item)}
                style={({ pressed }) => [
                  styles.tile,
                  { width: tile, height: tile },
                  chosen ? styles.tileChosen : null,
                  pressed ? { opacity: 0.75 } : null,
                ]}
              >
                <Image
                  source={imageSource(item.id, { thumbnail: true })}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                  transition={100}
                  cachePolicy="memory-disk"
                  recyclingKey={`${item.id}:thumb`}
                  accessibilityIgnoresInvertColors
                />
                {chosen ? (
                  <View style={styles.orderBadge}>
                    <AppText variant="micro" color={colors.accentInk}>
                      {order + 1}
                    </AppText>
                  </View>
                ) : (
                  <View style={styles.emptyBadge} />
                )}
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {source === "phone" &&
      access === "granted" &&
      !phoneLoading &&
      !phoneError ? (
        <View style={styles.grid}>
          {phoneItems.map((item) => {
            const order = selectionPosition(phoneSelection, item.id);
            const chosen = order > 0;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityState={{ selected: chosen }}
                accessibilityLabel={(() => {
                  const name = `${item.kind === "video" ? t("media.picker.video") : t("media.picker.photo")}${
                    item.filename ? ` ${item.filename}` : ""
                  }`;
                  return chosen
                    ? t("media.picker.deselectItem", { name })
                    : t("media.picker.selectItem", { name });
                })()}
                onPress={() => togglePhone(item)}
                style={({ pressed }) => [
                  styles.tile,
                  { width: tile, height: tile },
                  chosen ? styles.tileChosen : null,
                  pressed ? { opacity: 0.75 } : null,
                ]}
              >
                {item.kind === "video" ? (
                  <GalleryVideoThumb uri={item.uri} />
                ) : (
                  <Image
                    source={{ uri: item.uri }}
                    style={StyleSheet.absoluteFill}
                    contentFit="cover"
                    transition={80}
                    cachePolicy="memory-disk"
                    accessibilityIgnoresInvertColors
                  />
                )}
                {chosen ? (
                  <View style={styles.orderBadge}>
                    <AppText variant="micro" color={colors.accentInk}>
                      {order}
                    </AppText>
                  </View>
                ) : (
                  <View style={styles.emptyBadge} />
                )}
              </Pressable>
            );
          })}
        </View>
      ) : null}

    </Sheet>
  );
}

const styles = createStyles(() => ({
  heading: { gap: 2, paddingTop: 2 },
  sources: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  segment: {
    flex: 1,
    flexDirection: "row",
    padding: 3,
    borderRadius: radius.medium,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.ruleStrong,
    backgroundColor: colors.raised,
  },
  segmentItem: {
    flex: 1,
    minHeight: 36,
    borderRadius: radius.small,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
  },
  segmentActive: {
    backgroundColor: colors.accent,
  },
  segmentText: {
    fontFamily: fonts.uiMedium,
  },
  camera: {
    width: 44,
    height: 44,
    borderRadius: radius.full,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.ruleStrong,
    backgroundColor: colors.raised,
  },
  sourceDisabled: { opacity: 0.4 },
  listHeading: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 4,
  },
  center: { paddingVertical: 28, alignItems: "center", gap: 12 },
  centerText: { textAlign: "center", maxWidth: 260 },
  allow: {
    minHeight: 40,
    paddingHorizontal: 18,
    borderRadius: radius.full,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.accent,
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: GAP,
  },
  tile: {
    borderRadius: radius.small,
    overflow: "hidden",
    backgroundColor: colors.raised,
  },
  tileChosen: {
    borderWidth: 2,
    borderColor: colors.accent,
  },
  orderBadge: {
    position: "absolute",
    top: 4,
    right: 4,
    minWidth: 22,
    height: 22,
    paddingHorizontal: 4,
    borderRadius: radius.small,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.accent,
  },
  emptyBadge: {
    position: "absolute",
    top: 5,
    right: 5,
    width: 20,
    height: 20,
    borderRadius: radius.small,
    borderWidth: 1.5,
    borderColor: withAlpha(m3Media.ink, 0.65),
    backgroundColor: withAlpha(m3Media.scrim, 0.22),
  },
  pinnedHeader: { gap: space.sm },
  actionBar: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: space.sm,
    rowGap: space.xs,
    minHeight: layout.touch,
    paddingBottom: space.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.rule,
  },
  actionStatus: { flexShrink: 1, fontFamily: fonts.uiMedium },
  actionButtons: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    marginStart: "auto",
  },
  clear: {
    minHeight: layout.touch,
    minWidth: layout.touch,
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  clearText: { fontFamily: fonts.uiMedium },
  add: {
    minHeight: layout.touch,
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.accent,
  },
  addDisabled: { opacity: 0.4 },
  addText: { fontFamily: fonts.uiMedium },
}));
