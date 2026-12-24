import { Pressable, StyleSheet, View } from "react-native";

import { AppText } from "@/components/ui/app-text";
import { IconButton } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/ui/icons";
import { Rule } from "@/components/ui/rule";
import { Sheet } from "@/components/ui/sheet";
import { tapLight } from "@/lib/haptics";
import { useI18n } from "@/lib/i18n";
import { createStyles, useThemeVersion, colors, fonts, radius, space } from "@/lib/theme";

export interface PostActionItem {
  key: string;
  icon: IconName;
  label: string;
  hint?: string;
  tone?: "default" | "danger";
  disabled?: boolean;
  busy?: boolean;
  onPress: () => void;
}

/**
 * Long-press/More actions for one feed post. Reusable for any feed platform:
 * the caller supplies the localized labels and what each action does.
 */
export function PostActionsSheet({
  visible,
  title,
  subtitle,
  actions,
  onClose,
  onClosed,
}: {
  visible: boolean;
  title: string;
  subtitle?: string;
  actions: readonly PostActionItem[];
  onClose: () => void;
  onClosed?: () => void;
}) {
  useThemeVersion();
  const { t } = useI18n();
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      onClosed={onClosed}
      maxHeightRatio={0.78}
    >
      <View style={styles.content}>
        <View style={styles.header}>
          <View style={styles.headerCopy}>
            <AppText variant="section" numberOfLines={2}>
              {title}
            </AppText>
            {subtitle ? (
              <AppText variant="micro" color={colors.muted} numberOfLines={1}>
                {subtitle}
              </AppText>
            ) : null}
          </View>
          <IconButton
            icon="close"
            label={t("common.close")}
            color={colors.mutedStrong}
            onPress={onClose}
          />
        </View>

        <View style={styles.actions}>
          {actions.map((action) => (
            <View key={action.key}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={action.label}
                accessibilityState={{
                  disabled: action.disabled || action.busy,
                  busy: action.busy,
                }}
                disabled={action.disabled || action.busy}
                onPress={() => {
                  if (action.disabled || action.busy) return;
                  tapLight();
                  action.onPress();
                }}
                style={({ pressed }) => [
                  styles.action,
                  action.disabled || action.busy ? styles.actionDisabled : null,
                  pressed ? { backgroundColor: colors.wash } : null,
                ]}
              >
                <View
                  style={[
                    styles.actionGlyph,
                    action.tone === "danger" ? styles.actionGlyphDanger : null,
                  ]}
                >
                  <Icon
                    name={action.icon}
                    size={19}
                    color={
                      action.tone === "danger" ? colors.danger : colors.ink
                    }
                  />
                </View>
                <View style={styles.actionCopy}>
                  <AppText
                    variant="body"
                    color={
                      action.tone === "danger" ? colors.danger : colors.ink
                    }
                  >
                    {action.label}
                  </AppText>
                  {action.hint ? (
                    <AppText variant="micro" color={colors.muted}>
                      {action.hint}
                    </AppText>
                  ) : null}
                </View>
              </Pressable>
              <Rule />
            </View>
          ))}
        </View>
      </View>
    </Sheet>
  );
}

const styles = createStyles(() => ({
  content: { gap: space.xs },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingBottom: space.sm,
  },
  headerCopy: { flex: 1, gap: 2, minWidth: 0 },
  actions: { paddingHorizontal: space.md },
  action: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.md,
    paddingHorizontal: space.xs,
    borderRadius: radius.control,
  },
  actionDisabled: { opacity: 0.45 },
  actionGlyph: {
    width: 38,
    height: 38,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.raised,
  },
  actionGlyphDanger: { backgroundColor: colors.wash },
  actionCopy: { flex: 1, gap: 2, minWidth: 0 },
}));
