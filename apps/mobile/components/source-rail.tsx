import { useReducedMotion } from "@/lib/reduced-motion";
import { useEffect } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";;

import { accountStatusLabel, accountsForSource, sourceLabel } from "@/lib/beta";
import { useI18n } from "@/lib/i18n";
import { AppText } from "@/components/ui/app-text";
import { motion } from "@/lib/motion";
import { radius, m3Media, m3Colors, withAlpha, createStyles, useThemeVersion, colors, fonts } from "@/lib/theme";
import type { BridgeAccount, ChatSource } from "@/lib/types";

/**
 * The active chip eases its wash and border in over one press duration instead
 * of snapping. Colour and scale only, so it never re-lays-out the rail.
 */
function useActiveChip(active: boolean) {
  const reduced = useReducedMotion();
  const progress = useSharedValue(active ? 1 : 0);

  useEffect(() => {
    const next = active ? 1 : 0;
    progress.value = reduced
      ? next
      : withTiming(next, {
          duration: motion.duration.press,
          easing: motion.easing.out,
        });
  }, [active, progress, reduced]);

  return useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(progress.value, [0, 1], [
      withAlpha(m3Media.scrim, 0),
      colors.wash,
    ]),
    borderColor: interpolateColor(progress.value, [0, 1], [
      colors.rule,
      colors.edge,
    ]),
    transform: [{ scale: 1 + progress.value * 0.02 }],
  }));
}

interface SourceRailProps {
  sources: ChatSource[];
  activeSource: ChatSource | "all";
  onSelectSource: (source: ChatSource | "all") => void;
  accounts: BridgeAccount[];
  activeAccountId: string | "all";
  onSelectAccount: (accountId: string | "all") => void;
}

export function SourceRail({
  sources,
  activeSource,
  onSelectSource,
  accounts,
  activeAccountId,
  onSelectAccount,
}: SourceRailProps) {
  useThemeVersion();
  const { t } = useI18n();
  const visibleAccounts = accountsForSource(accounts, activeSource);

  return (
    <View style={styles.root}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.rail}
        accessibilityLabel={t("a11y.filterBySource")}
      >
        <RailChip
          label={t("a11y.all")}
          active={activeSource === "all"}
          onPress={() => onSelectSource("all")}
        />
        {sources.map((source) => (
          <RailChip
            key={source}
            label={sourceLabel(source)}
            active={activeSource === source}
            onPress={() => onSelectSource(source)}
          />
        ))}
      </ScrollView>

      {visibleAccounts.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.accounts}
          accessibilityLabel={t("a11y.switchAccount")}
        >
          <AccountChip
            label={t("a11y.allAccounts")}
            active={activeAccountId === "all"}
            onPress={() => onSelectAccount("all")}
          />
          {visibleAccounts.map((account) => (
            <AccountChip
              key={account.id}
              label={account.display_name}
              status={account.status}
              active={activeAccountId === account.id}
              onPress={() => onSelectAccount(account.id)}
            />
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}

function RailChip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  useThemeVersion();
  const activeStyle = useActiveChip(active);
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      accessibilityLabel={`${label} conversations`}
      onPress={onPress}
      style={({ pressed }) => (pressed ? styles.pressed : null)}
    >
      <Animated.View style={[styles.chip, activeStyle]}>
        <AppText
          variant="body"
          color={active ? colors.ink : colors.moss}
          style={[styles.chipText, active ? styles.chipTextActive : null]}
        >
          {label}
        </AppText>
      </Animated.View>
    </Pressable>
  );
}

function AccountChip({
  label,
  active,
  status,
  onPress,
}: {
  label: string;
  active: boolean;
  status?: BridgeAccount["status"];
  onPress: () => void;
}) {
  useThemeVersion();
  const connected = status === "connected";
  const attention = status === "error" || status === "connecting";
  const activeStyle = useActiveChip(active);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={
        status ? `${label}, ${accountStatusLabel(status)}` : label
      }
      onPress={onPress}
      style={({ pressed }) => (pressed ? styles.pressed : null)}
    >
      <Animated.View style={[styles.accountChip, activeStyle]}>
        {status ? (
          <View
            style={[
              styles.dot,
              connected
                ? styles.dotOn
                : attention
                  ? styles.dotAttention
                  : styles.dotOff,
            ]}
          />
        ) : null}
        <AppText variant="micro" color={active ? colors.ink : colors.moss}>
          {label}
        </AppText>
      </Animated.View>
    </Pressable>
  );
}

const styles = createStyles(() => ({
  root: { gap: 0 },
  rail: {
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 8,
    alignItems: "center",
  },
  chip: {
    minHeight: 30,
    paddingHorizontal: 11,
    justifyContent: "center",
    borderRadius: radius.medium,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.rule,
  },
  pressed: { opacity: 0.6 },
  chipText: { fontSize: 13, lineHeight: 18 },
  chipTextActive: { fontFamily: fonts.uiMedium },
  accounts: {
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 2,
    alignItems: "center",
  },
  accountChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    minHeight: 28,
    paddingHorizontal: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.rule,
    borderRadius: radius.medium,
  },
  dot: { width: 5, height: 5, borderRadius: radius.extraSmall, borderWidth: 1 },
  dotOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  dotOff: { backgroundColor: colors.transparent, borderColor: colors.moss },
  dotAttention: { backgroundColor: colors.signal, borderColor: colors.signal },
}));
