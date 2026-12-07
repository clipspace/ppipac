//Co-created by ai DeepSeek V4.1 Flash 1017
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "./ui/app-text";
import { SOURCE_IDS, sourceLabel } from "@/lib/beta";
import { useI18n } from "@/lib/i18n";
import { colors, fonts, radius } from "@/lib/theme";
import type { BridgeAccount, Source } from "@/lib/types";

/**
 * Compact row of every supported source. Shown on the inbox while fewer than
 * two sources are connected, so a new install can add apps without hunting
 * through Settings.
 */
export function AddApps({
  accounts,
  whatsappConnected,
  onOpen,
}: {
  accounts: BridgeAccount[];
  whatsappConnected: boolean;
  onOpen: (source: Source) => void;
}) {
  const { t } = useI18n();

  return (
    <View style={styles.section}>
      <AppText variant="label" style={styles.heading}>
        {t("chat.connectSource")}
      </AppText>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
        accessibilityLabel={t("chat.connectSource")}
      >
        {SOURCE_IDS.map((source) => {
          const connected =
            source === "whatsapp"
              ? whatsappConnected
              : accounts.some(
                  (account) =>
                    account.source === source && account.status === "connected",
                );
          const state = connected
            ? t("chat.sourceConnected")
            : t("chat.sourceOff");
          const primary = source === "whatsapp" && !connected;

          return (
            <Pressable
              key={source}
              onPress={() => onOpen(source)}
              accessibilityRole="button"
              accessibilityLabel={`${sourceLabel(source)}, ${state}`}
              style={({ pressed }) => [
                styles.card,
                primary ? styles.cardPrimary : null,
                pressed ? { opacity: 0.7 } : null,
              ]}
            >
              <View style={styles.stateRow}>
                <View
                  style={[
                    styles.dot,
                    { backgroundColor: connected ? colors.ink : colors.signal },
                  ]}
                />
                <AppText
                  variant="micro"
                  color={connected ? colors.moss : colors.signal}
                >
                  {state}
                </AppText>
              </View>
              <AppText variant="body" style={styles.label} numberOfLines={1}>
                {sourceLabel(source)}
              </AppText>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { paddingTop: 8, gap: 6 },
  heading: { paddingHorizontal: 16 },
  row: { paddingHorizontal: 16, gap: 8 },
  card: {
    minWidth: 108,
    paddingHorizontal: 11,
    paddingVertical: 9,
    gap: 3,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.rule,
    backgroundColor: colors.paperSunk,
  },
  cardPrimary: { borderColor: colors.signal },
  stateRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  label: { fontFamily: fonts.uiMedium, lineHeight: 19 },
});
