//Co-created by ai DeepSeek V4.1 Flash 1017
import { Pressable, StyleSheet, View } from "react-native";

import { AppText } from "./ui/app-text";
import { Icon } from "./ui/icons";
import { SOURCE_IDS, sourceLabel } from "@/lib/beta";
import { useI18n } from "@/lib/i18n";
import { colors, fonts } from "@/lib/theme";
import type { BridgeAccount, Source } from "@/lib/types";

/**
 * Every supported source as a row. Lives inside the "Add apps" sheet on the
 * inbox, so the card row no longer eats a third of the screen on a new install.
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
    <View accessibilityLabel={t("chat.connectSource")}>
      {SOURCE_IDS.map((source, index) => {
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

        return (
          <Pressable
            key={source}
            onPress={() => onOpen(source)}
            accessibilityRole="button"
            accessibilityLabel={`${sourceLabel(source)}, ${state}`}
            style={({ pressed }) => [
              styles.row,
              index > 0 ? styles.divider : null,
              pressed ? { opacity: 0.65 } : null,
            ]}
          >
            <View
              style={[styles.port, connected ? styles.portOn : styles.portOff]}
            />
            <AppText variant="body" style={styles.label} numberOfLines={1}>
              {sourceLabel(source)}
            </AppText>
            <AppText
              variant="micro"
              color={connected ? colors.success : colors.moss}
            >
              {state}
            </AppText>
            <Icon name="chevronRight" size={16} color={colors.moss} />
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 52,
  },
  divider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.rule,
  },
  port: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    borderWidth: 1.5,
    backgroundColor: "transparent",
  },
  /** A closed port is hollow moss, not an alarm. */
  portOff: { borderColor: colors.moss },
  /** A live line is a filled ok port. */
  portOn: { borderColor: colors.success, backgroundColor: colors.success },
  label: { flex: 1, fontFamily: fonts.uiMedium, lineHeight: 20 },
});
