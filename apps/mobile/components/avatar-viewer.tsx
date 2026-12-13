//Co-created by ai DeepSeek V4.1 Flash 1017

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Modal, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/lib/api";

import { AppText } from "./ui/app-text";
import { colors } from "@/lib/theme";

interface AvatarRequest {
  uri: string;
  title: string;
}

interface AvatarViewerApi {
  /** Open a profile photo full screen. Avatars without a photo do nothing. */
  show: (request: AvatarRequest) => void;
}

const AvatarViewerContext = createContext<AvatarViewerApi | null>(null);

/**
 * A profile photo reads too small in the header and in the contact sheet, so
 * tapping one enlarges it the way WhatsApp does: full screen, tap anywhere to
 * close. The photo request still carries the session headers, so this works
 * before the avatar cache has warmed up.
 */
export function AvatarViewerProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<AvatarRequest | null>(null);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const api_ = useMemo<AvatarViewerApi>(
    () => ({ show: (next) => setRequest(next) }),
    [],
  );
  const close = useCallback(() => setRequest(null), []);

  const side = Math.min(width, height) - 24;

  return (
    <AvatarViewerContext.Provider value={api_}>
      {children}
      <Modal
        visible={request !== null}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={close}
      >
        <Pressable
          style={styles.backdrop}
          onPress={close}
          accessibilityRole="button"
          accessibilityLabel={
            request ? `Profile photo of ${request.title}. Close` : "Close photo"
          }
        >
          <View style={[styles.center, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
            {request ? (
              <Image
                source={{ uri: request.uri, headers: api.mediaHeaders() }}
                style={{ width: side, height: side, borderRadius: 8 }}
                contentFit="contain"
                transition={140}
                accessibilityIgnoresInvertColors
              />
            ) : null}
            {request ? (
              <AppText variant="body" color={colors.text} style={styles.title} numberOfLines={2}>
                {request.title}
              </AppText>
            ) : null}
          </View>
        </Pressable>
      </Modal>
    </AvatarViewerContext.Provider>
  );
}

/** Null outside the workspace (the web smoke pages do not enlarge avatars). */
export function useAvatarViewer(): AvatarViewerApi | null {
  return useContext(AvatarViewerContext);
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.92)",
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 14,
    paddingHorizontal: 12,
  },
  title: {
    textAlign: "center",
  },
});
