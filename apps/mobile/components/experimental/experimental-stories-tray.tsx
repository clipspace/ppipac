import { useReducedMotion } from "@/lib/reduced-motion";
import { m3Durations } from "@/lib/m3-motion";
/**
 * Horizontal Instagram Stories tray for the experimental mixed feed.
 *
 * Avatars keep the server's tray order; an unseen user gets a pink ring and a
 * fully locally-seen user gets a muted ring. Users whose tray entry had no
 * playable items were already dropped by the normalizer, so there are no dead
 * rings. While the first request is in flight a quiet skeleton holds the row.
 */

import { useEffect, useRef } from "react";
import { Animated, Pressable, ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "@/components/ui/app-text";
import { InitialsAvatar } from "@/components/initials-avatar";
import {
  isStoryUserSeen,
  storyAvatarUrl,
  type StoriesSeenMap,
} from "@/lib/instagram-stories";
import { tapLight } from "@/lib/haptics";
import { useI18n } from "@/lib/i18n";
import { radius, createStyles, useThemeVersion, colors, fonts } from "@/lib/theme";
import type { InstagramStoriesTrayItem } from "@/lib/types";

const SKELETON_COUNT = 5;
/** 68dp ring − 2×2.5dp border − 2×3dp gap. */
const TRAY_AVATAR_SIZE = 57;

export interface ExperimentalStoriesTrayProps {
  tray: readonly InstagramStoriesTrayItem[];
  accountId: string | null;
  seen: StoriesSeenMap;
  loading?: boolean;
  /** The linked account's Instagram pk, used for the "Your story" label. */
  selfPk?: string | null;
  onOpen: (userIndex: number) => void;
}

function TraySkeleton() {
  useThemeVersion();
  const reduced = useReducedMotion();
  const pulse = useRef(new Animated.Value(0.55)).current;
  useEffect(() => {
    if (reduced) {
      pulse.setValue(0.75);
      return;
    }
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.95,
          duration: m3Durations.extraLong3,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.55,
          duration: m3Durations.extraLong3,
          useNativeDriver: true,
        }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [pulse, reduced]);
  return (
    <View style={styles.skeletonRow} accessibilityElementsHidden>
      {Array.from({ length: SKELETON_COUNT }).map((_, index) => (
        <View key={index} style={styles.skeletonItem}>
          <Animated.View style={[styles.skeletonCircle, { opacity: pulse }]} />
          <Animated.View style={[styles.skeletonLabel, { opacity: pulse }]} />
        </View>
      ))}
    </View>
  );
}

function TrayAvatar({ item }: { item: InstagramStoriesTrayItem }) {
  const name = item.user.full_name || item.user.username || "?";
  return (
    <InitialsAvatar
      title={name}
      colorKey={item.user.username || item.user.pk || name}
      size={TRAY_AVATAR_SIZE}
      uri={storyAvatarUrl(item.user.avatar_url)}
      priority="normal"
      transition={160}
    />
  );
}

export function ExperimentalStoriesTray({
  tray,
  accountId,
  seen,
  loading = false,
  selfPk,
  onOpen,
}: ExperimentalStoriesTrayProps) {
  useThemeVersion();
  const { t } = useI18n();
  if (!accountId) return null;
  if (tray.length === 0) {
    return loading ? <TraySkeleton /> : null;
  }
  const now = Date.now();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
      style={styles.scroll}
      accessibilityLabel={t("experimental.stories.trayLabel")}
    >
      {tray.map((entry, index) => {
        const isSeen = isStoryUserSeen(entry, accountId, seen, now);
        const isSelf = Boolean(
          selfPk && entry.user.pk && entry.user.pk === selfPk,
        );
        const label = isSelf
          ? t("experimental.stories.yourStory")
          : entry.user.username;
        const ringColor = isSeen ? colors.outlineVariant : colors.primary;
        return (
          <Pressable
            key={entry.user.pk || entry.user.username || index}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityHint={t("experimental.stories.open")}
            onPress={() => {
              tapLight();
              onOpen(index);
            }}
            style={({ pressed }) => [
              styles.item,
              pressed ? styles.itemPressed : null,
            ]}
          >
            <View
              style={[
                styles.ring,
                { borderColor: ringColor },
                isSeen ? styles.ringSeen : null,
              ]}
            >
              <View style={styles.ringInner}>
                <TrayAvatar item={entry} />
              </View>
            </View>
            <AppText
              variant="micro"
              color={isSeen ? colors.muted : colors.ink}
              numberOfLines={1}
              style={styles.label}
            >
              {label}
            </AppText>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = createStyles(() => ({
  scroll: { marginHorizontal: -4 },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  item: {
    width: 74,
    alignItems: "center",
  },
  itemPressed: { opacity: 0.72 },
  ring: {
    width: 68,
    height: 68,
    borderRadius: radius.full,
    borderWidth: 2.5,
    padding: 3,
    backgroundColor: colors.paper,
  },
  ringSeen: {
    borderWidth: 2,
    padding: 3.5,
  },
  ringInner: {
    width: TRAY_AVATAR_SIZE,
    height: TRAY_AVATAR_SIZE,
    borderRadius: radius.full,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.wash,
  },
  label: {
    marginTop: 6,
    width: 74,
    textAlign: "center",
    fontFamily: fonts.uiMedium,
  },
  skeletonRow: {
    flexDirection: "row",
    gap: 12,
    paddingVertical: 2,
  },
  skeletonItem: {
    width: 74,
    alignItems: "center",
    gap: 8,
  },
  skeletonCircle: {
    width: 68,
    height: 68,
    borderRadius: radius.full,
    backgroundColor: colors.rule,
  },
  skeletonLabel: {
    width: 48,
    height: 9,
    borderRadius: radius.small,
    backgroundColor: colors.rule,
  },
}));
