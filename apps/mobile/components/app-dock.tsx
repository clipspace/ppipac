import { useCallback, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { usePathname, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "@/components/ui/app-text";
import { Icon, type IconName } from "@/components/ui/icons";
import {
  dockItemForRoute,
  dockSegments,
  findClipPalChatId,
  isClipPalChat,
  type DockItemId,
} from "@/lib/app-dock";
import { openAssistantChat } from "@/lib/assistant";
import { useI18n } from "@/lib/i18n";
import { queryKeys, useCachedData } from "@/lib/query";
import { colors, radius } from "@/lib/theme";
import type { BetaChat, ChatRow } from "@/lib/types";

/** The row of items; the bottom safe-area inset is added on top of it. */
export const APP_DOCK_HEIGHT = 60;

// Bundled at build time, so the dock icon needs no network or auth.
const CLIP_PAL_AVATAR = require("../assets/clip-pal.png");

const ORDER: readonly DockItemId[] = [
  "messages",
  "clipPal",
  "settings",
  "account",
];

const ICONS: Partial<Record<DockItemId, IconName>> = {
  messages: "chat",
  settings: "settings",
  account: "user",
};

/**
 * Persistent bottom destinations: Messages, clip pal, Settings, Account.
 *
 * It lives in the workspace layout, so it is one instance across the stack
 * instead of one per screen. It renders nothing where a destination does not
 * own the screen: a normal conversation (the composer owns the bottom), the
 * modals and the other stack screens. The clip pal conversation is the one
 * chat where the dock stays, because it is itself a destination.
 */
export function AppDock() {
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { t } = useI18n();
  const [openingClipPal, setOpeningClipPal] = useState(false);

  const segments = dockSegments(pathname);
  const openChatId = segments[0] === "chat" ? (segments[1] ?? null) : null;
  const rows = useCachedData<ChatRow[]>(queryKeys.chats);
  const openChat = useCachedData<BetaChat>(queryKeys.chat(openChatId ?? ""));
  const clipPalChatId =
    findClipPalChatId(rows) ??
    (openChat && isClipPalChat(openChat) ? openChat.id : null);
  const active = dockItemForRoute(segments, { clipPalChatId });

  const openClipPal = useCallback(async () => {
    if (openingClipPal) return;
    // The inbox cache already knows the room: go straight there.
    if (clipPalChatId) {
      router.navigate({
        pathname: "/(app)/chat/[id]",
        params: { id: clipPalChatId },
      });
      return;
    }
    // First open (or a cold cache): the server resolves the reserved room.
    setOpeningClipPal(true);
    try {
      const id = await openAssistantChat();
      router.navigate({ pathname: "/(app)/chat/[id]", params: { id } });
    } catch {
      // The assistant screen owns the retry and the error line.
      router.navigate("/(app)/assistant");
    } finally {
      setOpeningClipPal(false);
    }
  }, [clipPalChatId, openingClipPal, router]);

  // Hooks ran above; from here the dock can decide to draw nothing.
  if (!active) return null;

  const press = (item: DockItemId) => {
    if (item === active) return;
    if (item === "messages") router.navigate("/(app)");
    else if (item === "settings") router.navigate("/(app)/settings");
    else if (item === "account") router.navigate("/(app)/accounts");
    else void openClipPal();
  };

  const label = (item: DockItemId) => {
    if (item === "messages") return t("nav.conversations");
    if (item === "clipPal") return "clip pal";
    if (item === "settings") return t("nav.settings");
    return t("settings.account");
  };

  return (
    <View
      style={[styles.dock, { paddingBottom: insets.bottom }]}
      accessibilityRole="tablist"
    >
      {ORDER.map((item) => {
        const selected = item === active;
        const icon = ICONS[item];
        const ink = selected ? colors.accent : colors.muted;
        return (
          <Pressable
            key={item}
            accessibilityRole="tab"
            accessibilityLabel={label(item)}
            accessibilityState={{ selected }}
            onPress={() => press(item)}
            style={styles.item}
          >
            <View style={[styles.itemInner, selected ? styles.itemActive : null]}>
              {icon ? (
                <Icon name={icon} size={20} color={ink} />
              ) : (
                <Image
                  source={CLIP_PAL_AVATAR}
                  style={[
                    styles.clipPalIcon,
                    selected ? null : styles.clipPalIconIdle,
                  ]}
                  contentFit="cover"
                  accessibilityIgnoresInvertColors
                />
              )}
              <AppText
                variant="micro"
                numberOfLines={1}
                color={ink}
                style={styles.label}
              >
                {label(item)}
              </AppText>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    flexDirection: "row",
    alignItems: "stretch",
    backgroundColor: colors.paper,
    // A hairline is the whole separation: the dock never floats.
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.rule,
  },
  item: {
    flex: 1,
    minHeight: APP_DOCK_HEIGHT,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
    paddingVertical: 6,
  },
  itemInner: {
    minWidth: 64,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  itemActive: { backgroundColor: colors.highlight },
  // A circle, sitting in the same slot as the 20 dp icons.
  clipPalIcon: { width: 22, height: 22, borderRadius: 11 },
  // Inactive items use muted ink; the picture dims instead of tinting.
  clipPalIconIdle: { opacity: 0.7 },
  label: { fontSize: 10, lineHeight: 13 },
});
