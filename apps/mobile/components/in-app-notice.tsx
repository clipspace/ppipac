import { useReducedMotion } from "@/lib/reduced-motion";
import { useEffect } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  FadeIn,
  FadeInDown,
  FadeOut,
  FadeOutUp,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";;
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { openNoticeChat } from "@/lib/chat-nav";
import { getActiveChatForNotifications } from "@/lib/push";
import { formatTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { motion } from "@/lib/motion";
import { m3Durations, m3MotionPatterns } from "@/lib/m3-motion";
import { m3Layout, m3Shape } from "@/lib/m3";
import {
  noticeAccessibilityLabel,
  noticeMessageLine,
} from "@/lib/notice-copy";
import { queryKeys } from "@/lib/query";
import { useRealtime } from "@/lib/realtime";
import { createStyles, useThemeVersion, colors, fonts, radius } from "@/lib/theme";
import type { ChatRow } from "@/lib/types";
import { ChatAvatar } from "./chat-avatar";
import { AppText } from "./ui/app-text";
import { IconButton } from "./ui/button";

const AUTO_DISMISS_MS = m3MotionPatterns.snackbarEnter.autoDismiss;
/** Upward travel, or upward velocity, that counts as "dismiss". */
const SWIPE_DISTANCE = 36;
const SWIPE_VELOCITY = 500;

/**
 * Foreground notification. No native notification permission is requested in
 * this build: the banner is only shown while the app is active, which is
 * exactly when an in-app notice is useful.
 *
 * One notice at a time: the realtime state holds a single notice, so a newer
 * message replaces the old banner instead of stacking.
 */
export function InAppNotice() {
  useThemeVersion();
  const { t } = useI18n();
  const realtime = useRealtime();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const queryClient = useQueryClient();
  const notice = realtime.notice;
  const dismiss = realtime.dismissNotice;

  const dragY = useSharedValue(0);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => dismiss(), AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [notice?.at, dismiss]);

  const swipe = Gesture.Pan()
    .activeOffsetY([-12, 12])
    .onUpdate((event) => {
      // Only upward travel follows the finger; the banner never leaves a gap
      // above itself.
      dragY.value = Math.min(0, event.translationY);
    })
    .onEnd((event) => {
      if (
        event.translationY < -SWIPE_DISTANCE ||
        event.velocityY < -SWIPE_VELOCITY
      ) {
        runOnJS(dismiss)();
        return;
      }
      dragY.value = reduced
        ? 0
        : withTiming(0, {
            duration: motion.duration.quick,
            easing: motion.easing.out,
          });
    })
    .onFinalize((_event, success) => {
      // A cancelled pan never reached onEnd; put the card back either way.
      if (!success) {
        dragY.value = reduced
          ? 0
          : withTiming(0, {
              duration: m3Durations.short3,
              easing: motion.easing.emphasizedDecelerate,
            });
      }
    });

  const dragStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: dragY.value }],
  }));

  if (!notice) return null;

  const row = queryClient
    .getQueryData<ChatRow[]>(queryKeys.chats)
    ?.find((item) => item.chat.id === notice.chatId);
  const line = noticeMessageLine(notice, row);
  const time = formatTime(notice.at);

  const open = () => {
    dismiss();
    openNoticeChat(
      router,
      notice.chatId,
      getActiveChatForNotifications(),
    );
  };

  return (
    <Animated.View
      key={`${notice.chatId}:${notice.at}`}
      entering={
        reduced
          ? FadeIn.duration(m3Durations.short2)
          : FadeInDown.duration(m3MotionPatterns.snackbarEnter.duration).easing(
              motion.easing.emphasizedDecelerate,
            )
      }
      exiting={
        reduced
          ? FadeOut.duration(m3Durations.short2)
          : FadeOutUp.duration(m3MotionPatterns.snackbarExit.duration).easing(
              motion.easing.emphasizedAccelerate,
            )
      }
      style={[styles.wrap, { top: insets.top + 6 }]}
      pointerEvents="box-none"
    >
      <GestureDetector gesture={swipe}>
        <Animated.View style={[styles.card, dragStyle]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={noticeAccessibilityLabel(notice, line)}
            accessibilityHint={t("a11y.opensConversation")}
            onPress={open}
            style={({ pressed }) => [styles.main, pressed ? styles.pressed : null]}
          >
            <ChatAvatar chatId={notice.chatId} title={notice.title} size={36} />
            <View style={styles.body}>
              <View style={styles.titleRow}>
                <AppText
                  variant="meta"
                  color={colors.inverseOnSurface}
                  numberOfLines={1}
                  style={styles.title}
                >
                  {notice.title}
                </AppText>
                {time ? (
                  <AppText variant="meta" color={colors.inverseOnSurface} style={styles.time}>
                    {time}
                  </AppText>
                ) : null}
              </View>
              <AppText variant="meta" numberOfLines={1}>
                {line}
              </AppText>
            </View>
          </Pressable>
          <IconButton
            icon="close"
            label={t("a11y.dismissNotification")}
            size={16}
            color={colors.inverseOnSurface}
            onPress={dismiss}
          />
        </Animated.View>
      </GestureDetector>
    </Animated.View>
  );
}

const styles = createStyles(() => ({
  wrap: {
    position: "absolute",
    left: 16,
    right: 16,
    zIndex: 20,
  },
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    minHeight: m3Layout.snackbarMinHeight,
    backgroundColor: colors.inverseSurface,
    borderRadius: m3Shape.extraSmall,
    paddingLeft: 12,
    paddingRight: 4,
    paddingVertical: 6,
    shadowColor: colors.shadow,
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  main: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 4,
  },
  pressed: { opacity: 0.86 },
  body: { flex: 1, gap: 2 },
  titleRow: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  title: { flex: 1, fontFamily: fonts.uiSemibold },
  time: { flexShrink: 0 },
}));
