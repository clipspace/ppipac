//Co-created by ai DeepSeek V4.1 Flash 1017
import { Pressable, StyleSheet, View } from "react-native";

import { radius, createStyles, useThemeVersion, colors, fonts } from "@/lib/theme";
import type { AlbumSummary } from "@/lib/media-picker";
import { useI18n } from "@/lib/i18n";
import { AppText } from "./ui/app-text";
import { Icon } from "./ui/icons";
import { Notice } from "./ui/notice";
import { Sheet } from "./ui/sheet";
import { SkeletonBlock } from "./ui/skeleton";

/**
 * The album chooser behind the `Recents ▾` title and the floating FAB.
 *
 * Albums arrive already sorted newest-first by `sortAlbumsByRecency`; the
 * synthetic `Recents` row on top is the whole library, which is what WhatsApp
 * opens by default.
 */
export function GalleryAlbumsSheet({
  visible,
  albums,
  loading,
  error,
  selectedAlbumId,
  recentCount,
  onClose,
  onPick,
}: {
  visible: boolean;
  albums: readonly AlbumSummary[];
  loading: boolean;
  error: string | null;
  /** `null` means Recents. */
  selectedAlbumId: string | null;
  recentCount?: number;
  onClose: () => void;
  onPick: (albumId: string | null) => void;
}) {
  useThemeVersion();
  const { t } = useI18n();
  return (
    <Sheet visible={visible} onClose={onClose} maxHeightRatio={0.7}>
      <View style={styles.heading}>
        <AppText variant="title">{t("gallery.albums")}</AppText>
        <AppText variant="micro">{t("gallery.albumsIntro")}</AppText>
      </View>

      {error ? <Notice tone="danger">{error}</Notice> : null}

      <View style={styles.list}>
        <Row
          title={t("gallery.recents")}
          subtitle={t("gallery.everything")}
          count={recentCount}
          selected={selectedAlbumId === null}
          onPress={() => onPick(null)}
        />
        {albums.map((album) => (
          <Row
            key={album.id}
            title={album.title}
            count={album.assetCount}
            selected={selectedAlbumId === album.id}
            onPress={() => onPick(album.id)}
          />
        ))}
      </View>

      {loading ? (
        <View style={styles.skeletons}>
          {[0, 1, 2, 3].map((index) => (
            <SkeletonBlock
              key={index}
              style={styles.skeletonRow}
              radiusValue={10}
              delay={index * 70}
            />
          ))}
        </View>
      ) : null}

      {!loading && !error && albums.length === 0 ? (
        <AppText variant="meta" color={colors.muted}>
          {t("gallery.none")}
        </AppText>
      ) : null}
    </Sheet>
  );
}

function Row({
  title,
  subtitle,
  count,
  selected,
  onPress,
}: {
  title: string;
  subtitle?: string;
  count?: number;
  selected: boolean;
  onPress: () => void;
}) {
  useThemeVersion();
  const { t } = useI18n();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={t("gallery.albumA11y", { title })}
      style={({ pressed }) => [
        styles.row,
        selected ? styles.rowSelected : null,
        pressed ? { opacity: 0.75 } : null,
      ]}
    >
      <View style={styles.rowBody}>
        <AppText variant="body" style={styles.rowTitle} numberOfLines={1}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="micro" color={colors.muted} numberOfLines={1}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {typeof count === "number" ? (
        <AppText variant="micro" color={colors.muted}>
          {count}
        </AppText>
      ) : null}
      {selected ? <Icon name="check" size={16} color={colors.accent} /> : null}
    </Pressable>
  );
}

const styles = createStyles(() => ({
  heading: { gap: 3, paddingTop: 2, paddingBottom: 8 },
  list: { gap: 2 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 52,
    paddingHorizontal: 12,
    borderRadius: radius.medium,
  },
  rowSelected: { backgroundColor: colors.raised },
  rowBody: { flex: 1, minWidth: 0, gap: 1 },
  rowTitle: { fontFamily: fonts.uiMedium },
  skeletons: { gap: 6, paddingTop: 10 },
  skeletonRow: { height: 44, width: "100%" },
}));
