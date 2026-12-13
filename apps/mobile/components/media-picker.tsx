//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { Image } from "expo-image";
import { useQuery } from "@tanstack/react-query";
import type { MediaRef } from "@ppipac/contracts";

import { api } from "@/lib/api";
import { imageSource } from "@/lib/media";
import { colors, fonts, layout } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { TextButton } from "./ui/button";
import { Icon } from "./ui/icons";
import { Notice } from "./ui/notice";
import { Sheet } from "./ui/sheet";

const MAX_TILES = 90;
const GAP = 4;
const COLUMNS = 3;

/**
 * One place for every photo a message can carry.
 *
 * The two actions on top are the sources the phone offers — the camera and the
 * system gallery, which can hand back several photos at once. Under them sits
 * ppipac's own gallery, so a picture received in one chat can be forwarded
 * without saving it to the device first. Selection stays local until "Add",
 * which keeps a stray tap from sending anything on its own.
 */
export function MediaPicker({
  visible,
  limit,
  onClose,
  onAdd,
  onCamera,
  onPhone,
}: {
  visible: boolean;
  /** How many more photos the composer can take. */
  limit: number;
  onClose: () => void;
  onAdd: (media: MediaRef[]) => void;
  onCamera: () => void;
  onPhone: () => void;
}) {
  const { width } = useWindowDimensions();
  const [selected, setSelected] = useState<MediaRef[]>([]);
  const gallery = useQuery({
    queryKey: ["media-gallery"],
    queryFn: () => api.listGallery(MAX_TILES),
    enabled: visible,
    staleTime: 15_000,
  });
  const media = gallery.data ?? [];
  const tile = Math.max(
    56,
    Math.floor((width - layout.screenPadding * 2 - GAP * (COLUMNS - 1)) / COLUMNS),
  );

  useEffect(() => {
    if (!visible) setSelected([]);
  }, [visible]);

  function toggle(item: MediaRef) {
    setSelected((current) => {
      if (current.some((entry) => entry.id === item.id)) {
        return current.filter((entry) => entry.id !== item.id);
      }
      if (current.length >= limit) return current;
      return [...current, item];
    });
  }

  function commit() {
    if (selected.length === 0) return;
    onAdd(selected);
    setSelected([]);
    onClose();
  }

  const subtitle =
    limit <= 0
      ? "This message already has as many photos as it can carry."
      : `${limit} more ${limit === 1 ? "photo" : "photos"} can go with this message.`;

  return (
    <Sheet visible={visible} onClose={onClose} maxHeightRatio={0.93}>
      <View style={styles.heading}>
        <AppText variant="title">Send photos</AppText>
        <AppText variant="micro">{subtitle}</AppText>
      </View>

      <View style={styles.sources}>
        <Pressable
          onPress={onCamera}
          disabled={limit <= 0}
          accessibilityRole="button"
          accessibilityLabel="Take a photo with the camera"
          style={({ pressed }) => [
            styles.source,
            limit <= 0 ? styles.sourceDisabled : null,
            pressed ? { opacity: 0.7 } : null,
          ]}
        >
          <View style={styles.sourceIcon}>
            <Icon name="camera" size={19} color={colors.accent} />
          </View>
          <View style={styles.sourceBody}>
            <AppText variant="body" style={styles.sourceTitle}>
              Camera
            </AppText>
            <AppText variant="micro">Take a photo</AppText>
          </View>
        </Pressable>
        <Pressable
          onPress={onPhone}
          disabled={limit <= 0}
          accessibilityRole="button"
          accessibilityLabel="Choose photos from this phone"
          style={({ pressed }) => [
            styles.source,
            limit <= 0 ? styles.sourceDisabled : null,
            pressed ? { opacity: 0.7 } : null,
          ]}
        >
          <View style={styles.sourceIcon}>
            <Icon name="image" size={19} color={colors.accent} />
          </View>
          <View style={styles.sourceBody}>
            <AppText variant="body" style={styles.sourceTitle}>
              Phone gallery
            </AppText>
            <AppText variant="micro">Pick several</AppText>
          </View>
        </Pressable>
      </View>

      <View style={styles.listHeading}>
        <AppText variant="micro" color={colors.mutedStrong}>
          IN PPIPAC
        </AppText>
        {media.length > 0 ? (
          <AppText variant="micro">
            {media.length} {media.length === 1 ? "photo" : "photos"}
          </AppText>
        ) : null}
      </View>

      {gallery.isError ? (
        <Notice
          tone="danger"
          action={
            <TextButton onPress={() => void gallery.refetch()} color={colors.ink}>
              Retry
            </TextButton>
          }
        >
          {gallery.error instanceof Error
            ? gallery.error.message
            : "The gallery could not be loaded."}
        </Notice>
      ) : null}

      {gallery.isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.moss} />
        </View>
      ) : null}

      {!gallery.isLoading && !gallery.isError && media.length === 0 ? (
        <View style={styles.center}>
          <AppText variant="meta" style={styles.centerText}>
            No photos here yet. Send or receive one and it will show up.
          </AppText>
        </View>
      ) : null}

      <View style={styles.grid}>
        {media.map((item) => {
          const order = selected.findIndex((entry) => entry.id === item.id);
          const chosen = order >= 0;
          return (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityState={{ selected: chosen }}
              accessibilityLabel={`${chosen ? "Remove" : "Select"} ${item.file_name ?? "photo"}`}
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

      {selected.length > 0 ? (
        <View style={styles.footer}>
          <AppText variant="micro">
            {selected.length} selected
          </AppText>
          <Pressable
            onPress={commit}
            accessibilityRole="button"
            accessibilityLabel={`Add ${selected.length} photos to the message`}
            style={({ pressed }) => [
              styles.add,
              pressed ? { opacity: 0.85 } : null,
            ]}
          >
            <AppText variant="button" color={colors.accentInk}>
              Add {selected.length === 1 ? "photo" : `${selected.length} photos`}
            </AppText>
          </Pressable>
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  heading: { gap: 2, paddingTop: 2 },
  sources: {
    flexDirection: "row",
    gap: 8,
  },
  source: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 62,
    paddingHorizontal: 10,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.ruleStrong,
    backgroundColor: colors.raised,
  },
  sourceDisabled: { opacity: 0.4 },
  sourceIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.06)",
  },
  sourceBody: { flex: 1, minWidth: 0, gap: 1 },
  sourceTitle: { fontFamily: fonts.uiMedium },
  listHeading: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 4,
  },
  center: { paddingVertical: 28, alignItems: "center" },
  centerText: { textAlign: "center", maxWidth: 260 },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: GAP,
  },
  tile: {
    borderRadius: 10,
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
    borderRadius: 11,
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
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.65)",
    backgroundColor: "rgba(0,0,0,0.22)",
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingTop: 4,
  },
  add: {
    minHeight: 44,
    paddingHorizontal: 20,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.accent,
  },
});
