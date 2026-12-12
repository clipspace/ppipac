//Co-created by ai DeepSeek V4.1 Flash 1017
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { useQuery } from "@tanstack/react-query";
import type { MediaRef } from "@ppipac/contracts";

import { api } from "@/lib/api";
import { imageSource } from "@/lib/media";
import { colors, layout } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { TextButton } from "./ui/button";
import { Notice } from "./ui/notice";
import { Sheet } from "./ui/sheet";

const MAX_TILES = 90;
const GAP = 6;

/**
 * The photos that already live in ppipac. Attaching opens this instead of the
 * phone gallery, so a picture received in one chat can be sent to another
 * without saving it to the device first.
 */
export function GallerySheet({
  visible,
  onClose,
  onSelect,
  onPickDevice,
}: {
  visible: boolean;
  onClose: () => void;
  onSelect: (media: MediaRef) => void;
  /** Optional escape hatch for a photo that is not in ppipac yet. */
  onPickDevice?: () => void;
}) {
  const gallery = useQuery({
    queryKey: ["media-gallery"],
    queryFn: () => api.listGallery(MAX_TILES),
    enabled: visible,
    staleTime: 15_000,
  });
  const media = gallery.data ?? [];

  return (
    <Sheet visible={visible} onClose={onClose}>
      <View style={styles.content}>
        <View style={styles.header}>
          <View style={styles.heading}>
            <AppText variant="title">Photos in ppipac</AppText>
            <AppText variant="micro">
              {media.length > 0
                ? `${media.length} ${media.length === 1 ? "photo" : "photos"} from your conversations`
                : "Photos from your conversations appear here."}
            </AppText>
          </View>
          {onPickDevice ? (
            <TextButton
              onPress={() => {
                onClose();
                onPickDevice();
              }}
              color={colors.moss}
              accessibilityLabel="Choose a photo from the phone gallery"
            >
              Phone
            </TextButton>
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
            <AppText variant="meta">
              No photos yet. Send one once and it will show up here.
            </AppText>
          </View>
        ) : null}

        <View style={styles.grid}>
          {media.map((item) => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={`Attach ${item.file_name ?? "photo"}`}
              onPress={() => {
                onSelect(item);
                onClose();
              }}
              style={({ pressed }) => [
                styles.tile,
                pressed ? { opacity: 0.7 } : null,
              ]}
            >
              <Image
                source={imageSource(item.id, { thumbnail: true })}
                style={styles.image}
                contentFit="cover"
                transition={120}
                accessibilityIgnoresInvertColors
              />
            </Pressable>
          ))}
        </View>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: layout.screenPadding,
    paddingTop: 4,
  },
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    marginBottom: 14,
  },
  heading: { flex: 1, gap: 2 },
  center: {
    paddingVertical: 36,
    alignItems: "center",
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
  },
  tile: {
    width: "32%",
    aspectRatio: 1,
    marginBottom: GAP,
    borderRadius: 4,
    overflow: "hidden",
    backgroundColor: colors.wash,
  },
  image: { width: "100%", height: "100%" },
});
