import { useEffect } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, {
  FadeInUp,
  FadeOutUp,
  useReducedMotion,
} from "react-native-reanimated";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useRealtime } from "@/lib/realtime";
import { colors, fonts, radius } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { IconButton } from "./ui/button";

/**
 * Foreground notification. No native notification permission is requested in
 * this build: the banner is only shown while the app is active, which is
 * exactly when an in-app notice is useful.
 */
export function InAppNotice() {
  const realtime = useRealtime();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const notice = realtime.notice;
  const dismiss = realtime.dismissNotice;

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => dismiss(), 5_000);
    return () => clearTimeout(timer);
  }, [notice?.at, dismiss]);

  if (!notice) return null;

  return (
    <Animated.View
      entering={reduced ? undefined : FadeInUp.duration(180)}
      exiting={reduced ? undefined : FadeOutUp.duration(140)}
      style={[styles.wrap, { top: insets.top + 6 }]}
      pointerEvents="box-none"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`New message in ${notice.title}. ${notice.body}`}
        accessibilityHint="Opens the conversation"
        onPress={() => {
          dismiss();
          router.push({ pathname: "/(app)/chat/[id]", params: { id: notice.chatId } });
        }}
        style={({ pressed }) => [styles.notice, pressed ? { opacity: 0.86 } : null]}
      >
        <View style={styles.body}>
          <AppText variant="micro" color={colors.ink} style={styles.title} numberOfLines={1}>
            {notice.title}
          </AppText>
          <AppText variant="micro" numberOfLines={1}>
            {notice.body}
          </AppText>
        </View>
        <IconButton
          icon="close"
          label="Dismiss notification"
          size={15}
          color={colors.moss}
          onPress={realtime.dismissNotice}        />
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    left: 12,
    right: 12,
    zIndex: 20,
  },
  notice: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: colors.paperRaised,
    borderWidth: 1,
    borderColor: colors.edge,
    borderRadius: radius.card,
    paddingLeft: 12,
    paddingRight: 2,
    paddingVertical: 4,
    shadowColor: colors.ink,
    shadowOpacity: 0.12,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
  },
  body: { flex: 1, gap: 1, paddingVertical: 4 },
  title: { fontFamily: fonts.uiSemibold },
});
