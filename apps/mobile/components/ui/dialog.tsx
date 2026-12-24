import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  type ReactNode,
} from "react";
import { Modal, Pressable, StyleSheet, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import {
  dialogActions,
  dialogReducer,
  dialogTone,
  emptyDialogState,
  type DialogAction,
  type DialogRequest,
} from "@/lib/dialog";
import { tapLight } from "@/lib/haptics";
import { useI18n } from "@/lib/i18n";
import { motion } from "@/lib/motion";
import { colors, radius, space } from "@/lib/theme";

import { AppText } from "./app-text";

type DialogApi = {
  show: (dialog: DialogRequest) => void;
  dismiss: () => void;
};

const DialogContext = createContext<DialogApi | null>(null);

/**
 * The app's own alert: a calm card on the ppipac surface instead of the
 * grey Android window. Mounted once at the root so every screen and every
 * sheet can call `useDialog()`; the Modal makes it paint above sheets.
 */
export function DialogProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [state, dispatch] = useReducer(dialogReducer, emptyDialogState);

  const dismiss = useCallback(() => dispatch({ type: "dismiss" }), []);
  const show = useCallback(
    (dialog: DialogRequest) => dispatch({ type: "show", dialog }),
    [],
  );
  const api = useMemo(() => ({ show, dismiss }), [dismiss, show]);

  const current = state.current;
  const actions = current ? dialogActions(current) : [];
  const reduced = useReducedMotion();
  const cardScale = useSharedValue(0.96);

  useEffect(() => {
    if (!current) {
      // The Modal is fading out; reset so the next card enters from .96.
      cardScale.value = 0.96;
      return;
    }
    cardScale.value = reduced ? 1 : withSpring(1, motion.spring.snap);
  }, [cardScale, current, reduced]);

  const cardStyle = useAnimatedStyle(() => ({
    transform: [{ scale: cardScale.value }],
  }));

  function press(action: DialogAction) {
    tapLight();
    // Dismiss before the callback: one that opens another dialog should see
    // the queue, not the dialog it was pressed from.
    dispatch({ type: "dismiss" });
    action.onPress?.();
  }

  return (
    <DialogContext.Provider value={api}>
      {children}
      <Modal
        transparent
        visible={current !== null}
        animationType="fade"
        onRequestClose={dismiss}
        statusBarTranslucent
        presentationStyle="overFullScreen"
      >
        {current ? (
          <View style={styles.root}>
            <Pressable
              style={[StyleSheet.absoluteFill, styles.backdrop]}
              onPress={dismiss}
              accessibilityRole="button"
              accessibilityLabel={t("a11y.dismissDialog")}
            />
            <Animated.View
              style={[styles.card, cardStyle]}
              accessibilityViewIsModal
              accessibilityRole="alert"
              accessibilityLabel={current.title}
            >
              <View style={styles.copy}>
                <AppText
                  variant="section"
                  accessibilityLiveRegion="polite"
                >
                  {current.title}
                </AppText>
                {current.message ? (
                  <AppText variant="body" color={colors.moss}>
                    {current.message}
                  </AppText>
                ) : null}
              </View>
              <View
                style={[
                  styles.actions,
                  actions.length > 2 ? styles.actionsColumn : styles.actionsRow,
                ]}
              >
                {actions.map((action, index) => {
                  const tone = dialogTone(action);
                  return (
                    <Pressable
                      key={`${action.label}-${index}`}
                      accessibilityRole="button"
                      accessibilityLabel={action.label}
                      onPress={() => press(action)}
                      style={({ pressed }) => [
                        styles.action,
                        actions.length <= 2 ? styles.actionGrow : null,
                        tone === "danger"
                          ? styles.actionDanger
                          : tone === "cancel"
                            ? styles.actionCancel
                            : styles.actionPrimary,
                        pressed ? { opacity: 0.78 } : null,
                      ]}
                    >
                      <AppText
                        variant="button"
                        color={
                          tone === "danger"
                            ? colors.danger
                            : tone === "cancel"
                              ? colors.ink
                              : colors.paper
                        }
                      >
                        {action.label}
                      </AppText>
                    </Pressable>
                  );
                })}
              </View>
            </Animated.View>
          </View>
        ) : null}
      </Modal>
    </DialogContext.Provider>
  );
}

export function useDialog(): DialogApi {
  const api = useContext(DialogContext);
  if (!api) {
    throw new Error("useDialog must be used inside DialogProvider");
  }
  return api;
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: space.xl,
  },
  backdrop: {
    backgroundColor: colors.ink,
    opacity: 0.42,
  },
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
  actionsRow: { flexDirection: "row" },
  actionsColumn: { flexDirection: "column" },
  actionGrow: { flex: 1 },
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
  actionDanger: {
    backgroundColor: colors.transparent,
    borderColor: colors.danger,
  },
});
