import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Modal, Pressable, StyleSheet, View } from "react-native";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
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
import { m3Durations, m3MotionPatterns } from "@/lib/m3-motion";
import { m3Layout, m3Shape, m3State } from "@/lib/m3";
import { useReducedMotion } from "@/lib/reduced-motion";
import { createStyles, useThemeVersion, colors, withAlpha } from "@/lib/theme";

import { AppText } from "./app-text";

type DialogApi = {
  show: (dialog: DialogRequest) => void;
  dismiss: () => void;
};

const DialogContext = createContext<DialogApi | null>(null);

/**
 * M3 basic dialog. Enter: 300ms emphasizedDecelerate opacity 0→1 + scale
 * 0.9→1, scrim 0→32%; exit: 200ms emphasizedAccelerate opacity 1→0 + scale
 * 1→0.95. Radius 28, padding 24, surfaceContainerHigh, level 3, text buttons.
 */
export function DialogProvider({ children }: { children: ReactNode }) {
  useThemeVersion();
  const { t } = useI18n();
  const [state, dispatch] = useReducer(dialogReducer, emptyDialogState);

  const dismiss = useCallback(() => dispatch({ type: "dismiss" }), []);
  const show = useCallback(
    (dialog: DialogRequest) => dispatch({ type: "show", dialog }),
    [],
  );
  const api = useMemo(() => ({ show, dismiss }), [dismiss, show]);

  const current = state.current;
  const reduced = useReducedMotion();
  const [shown, setShown] = useState<DialogRequest | null>(null);
  const closingRef = useRef(false);
  const opacity = useSharedValue(0);
  const scale = useSharedValue(0.9);
  const scrim = useSharedValue(0);

  useEffect(() => {
    if (current) {
      closingRef.current = false;
      setShown(current);
      opacity.value = reduced
        ? 1
        : withTiming(1, {
            duration: m3MotionPatterns.dialogEnter.duration,
            easing: motion.easing.emphasizedDecelerate,
          });
      scale.value = reduced
        ? 1
        : withTiming(1, {
            duration: m3MotionPatterns.dialogEnter.duration,
            easing: motion.easing.emphasizedDecelerate,
          });
      scrim.value = withTiming(1, {
        duration: reduced ? m3Durations.short1 : m3MotionPatterns.dialogEnter.duration,
        easing: motion.easing.standard,
      });
      return;
    }
    if (!shown || closingRef.current) return;
    closingRef.current = true;
    const finish = () => {
      setShown(null);
      closingRef.current = false;
    };
    opacity.value = withTiming(0, {
      duration: reduced
        ? m3Durations.short1
        : m3MotionPatterns.dialogExit.duration,
      easing: motion.easing.emphasizedAccelerate,
    });
    scale.value = withTiming(
      reduced ? 1 : m3MotionPatterns.dialogExit.scaleTo,
      {
        duration: reduced
          ? m3Durations.short1
          : m3MotionPatterns.dialogExit.duration,
        easing: motion.easing.emphasizedAccelerate,
      },
    );
    scrim.value = withTiming(
      0,
      {
        duration: reduced
          ? m3Durations.short1
          : m3MotionPatterns.dialogExit.duration,
        easing: motion.easing.emphasizedAccelerate,
      },
      (finished) => {
        if (finished) runOnJS(finish)();
      },
    );
  }, [current, opacity, reduced, scale, scrim, shown]);

  const cardStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ scale: scale.value }],
  }));
  const scrimStyle = useAnimatedStyle(() => ({
    opacity: scrim.value * m3State.scrim,
  }));
  const actions = shown ? dialogActions(shown) : [];

  function press(action: DialogAction) {
    tapLight();
    dispatch({ type: "dismiss" });
    action.onPress?.();
  }

  return (
    <DialogContext.Provider value={api}>
      {children}
      <Modal
        transparent
        visible={shown !== null}
        animationType="none"
        onRequestClose={dismiss}
        statusBarTranslucent
        presentationStyle="overFullScreen"
      >
        {shown ? (
          <View style={styles.root}>
            <Animated.View
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, styles.backdrop, scrimStyle]}
            />
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={dismiss}
              accessibilityRole="button"
              accessibilityLabel={t("a11y.dismissDialog")}
            />
            <Animated.View
              style={[styles.card, cardStyle]}
              accessibilityViewIsModal
              accessibilityRole="alert"
              accessibilityLabel={shown.title}
            >
              <View style={styles.copy}>
                <AppText
                  variant="headlineSmall"
                  accessibilityLiveRegion="polite"
                >
                  {shown.title}
                </AppText>
                {shown.message ? (
                  <AppText variant="bodyMedium" color={colors.onSurfaceVariant}>
                    {shown.message}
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
                  const tint =
                    tone === "danger"
                      ? colors.error
                      : tone === "cancel"
                        ? colors.onSurfaceVariant
                        : colors.primary;
                  return (
                    <Pressable
                      key={`${action.label}-${index}`}
                      accessibilityRole="button"
                      accessibilityLabel={action.label}
                      android_ripple={{
                        color: withAlpha(String(tint), m3State.ripplePressed),
                        borderless: false,
                      }}
                      onPress={() => press(action)}
                      style={[
                        styles.action,
                        actions.length <= 2 ? styles.actionGrow : null,
                      ]}
                    >
                      <AppText variant="labelLarge" color={tint}>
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

const styles = createStyles(() => ({
  root: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  backdrop: {
    backgroundColor: colors.scrim,
  },
  card: {
    width: "100%",
    maxWidth: m3Layout.dialogMaxWidth,
    backgroundColor: colors.surfaceContainerHigh,
    borderRadius: m3Shape.extraLarge,
    padding: m3Layout.dialogPadding,
    gap: 24,
    elevation: 3,
    shadowColor: colors.shadow,
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  copy: { gap: 16 },
  actions: { gap: 8 },
  actionsRow: { flexDirection: "row", justifyContent: "flex-end" },
  actionsColumn: { flexDirection: "column", alignItems: "stretch" },
  actionGrow: { flexGrow: 1 },
  action: {
    minHeight: 48,
    paddingHorizontal: 12,
    borderRadius: m3Shape.full,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
}));
