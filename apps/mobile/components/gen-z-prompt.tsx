/**
 * First-login question: does this person want Gen Z mode?
 *
 * Mounted by the inbox, which only renders after authentication (unlock and
 * login screens never mount it). The prompt is shown while the persisted
 * `asked` flag is false; either answer writes `asked: true` atomically with
 * the chosen mode, so it appears once and a later Settings toggle never
 * re-arms it.
 */

import { Modal, Pressable, StyleSheet, View } from "react-native";

import { AppText } from "@/components/ui/app-text";
import {
  answerGenZPrompt,
  useGenZState,
} from "@/lib/gen-z";
import { useI18n } from "@/lib/i18n";
import { shouldAskGenZ } from "@/lib/gen-z-mode";
import { colors, radius, space } from "@/lib/theme";

export function GenZPrompt() {
  const { t } = useI18n();
  const { state, loaded } = useGenZState();
  const visible = loaded && shouldAskGenZ(state);

  function answer(enable: boolean) {
    void answerGenZPrompt(enable);
  }

  return (
    <Modal
      transparent
      visible={visible}
      animationType="fade"
      onRequestClose={() => answer(false)}
      statusBarTranslucent
      presentationStyle="overFullScreen"
    >
      <View style={styles.root}>
        <View style={[StyleSheet.absoluteFill, styles.backdrop]} />
        <View
          style={styles.card}
          accessibilityViewIsModal
          accessibilityRole="alert"
          accessibilityLabel={t("genz.promptTitle")}
        >
          <View style={styles.copy}>
            <AppText variant="section">{t("genz.promptTitle")}</AppText>
            <AppText variant="body" color={colors.moss}>
              {t("genz.promptBody")}
            </AppText>
          </View>
          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("genz.yes")}
              onPress={() => answer(true)}
              style={({ pressed }) => [
                styles.action,
                styles.actionPrimary,
                pressed ? { opacity: 0.78 } : null,
              ]}
            >
              <AppText variant="button" color={colors.paper}>
                {t("genz.yes")}
              </AppText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("genz.no")}
              onPress={() => answer(false)}
              style={({ pressed }) => [
                styles.action,
                styles.actionCancel,
                pressed ? { opacity: 0.78 } : null,
              ]}
            >
              <AppText variant="button" color={colors.ink}>
                {t("genz.no")}
              </AppText>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: space.xl,
  },
  backdrop: { backgroundColor: colors.ink, opacity: 0.42 },
  card: {
    width: "100%",
    maxWidth: 420,
    backgroundColor: colors.paperRaised,
    borderWidth: 1,
    borderColor: colors.edge,
    borderRadius: radius.sheet,
    padding: space.xl,
    gap: space.xl,
    shadowColor: colors.ink,
    shadowOpacity: 0.24,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
    elevation: 14,
  },
  copy: { gap: space.sm },
  actions: { gap: space.sm },
  action: {
    minHeight: 48,
    paddingHorizontal: space.lg,
    borderRadius: radius.control,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  actionPrimary: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  actionCancel: {
    backgroundColor: colors.transparent,
    borderColor: colors.edge,
  },
});
