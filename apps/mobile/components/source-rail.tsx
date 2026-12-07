import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { accountStatusLabel, accountsForSource, sourceLabel } from "@/lib/beta";
import { AppText } from "@/components/ui/app-text";
import { colors, fonts } from "@/lib/theme";
import type { BridgeAccount, ChatSource } from "@/lib/types";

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
  const visibleAccounts = accountsForSource(accounts, activeSource);

  return (
    <View style={styles.root}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.rail}
        accessibilityLabel="Filter conversations by source"
      >
        <RailChip
          label="All"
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
          accessibilityLabel="Switch account"
        >
          <AccountChip
            label="All accounts"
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
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      accessibilityLabel={`${label} conversations`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        active ? styles.chipActive : null,
        pressed ? { opacity: 0.6 } : null,
      ]}
    >
      <AppText
        variant="body"
        color={active ? colors.ink : colors.moss}
        style={[styles.chipText, active ? styles.chipTextActive : null]}
      >
        {label}
      </AppText>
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
  const connected = status === "connected";
  const attention = status === "error" || status === "connecting";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={
        status ? `${label}, ${accountStatusLabel(status)}` : label
      }
      onPress={onPress}
      style={({ pressed }) => [
        styles.accountChip,
        active ? styles.accountChipActive : null,
        pressed ? { opacity: 0.6 } : null,
      ]}
    >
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
    </Pressable>
  );
}

const styles = StyleSheet.create({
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
    borderRadius: 15,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.rule,
  },
  chipActive: {
    borderColor: colors.edge,
    backgroundColor: colors.wash,
  },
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
    borderRadius: 14,
  },
  accountChipActive: {
    borderColor: colors.edge,
    backgroundColor: colors.wash,
  },
  dot: { width: 5, height: 5, borderRadius: 3, borderWidth: 1 },
  dotOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  dotOff: { backgroundColor: colors.transparent, borderColor: colors.moss },
  dotAttention: { backgroundColor: colors.signal, borderColor: colors.signal },
});
