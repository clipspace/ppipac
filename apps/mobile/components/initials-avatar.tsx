import { forwardRef, memo, useCallback, useEffect, useState, type ComponentRef } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { Image } from "expo-image";

import { initials } from "@/lib/format";
import { avatarColorsForKey, createStyles, useThemeVersion, colors, fonts } from "@/lib/theme";
import { AppText } from "./ui/app-text";

export type AvatarPriority = "low" | "normal" | "high";

export interface InitialsAvatarProps {
  title: string;
  colorKey: string;
  size: number;
  /** Corner radius; defaults to a circle for the given size. */
  radius?: number;
  uri?: string | null;
  headers?: Record<string, string>;
  priority?: AvatarPriority;
  transition?: number;
  onError?: () => void;
  style?: StyleProp<ViewStyle>;
}

/**
 * Coloured initials that stay painted while a profile photo loads. The photo
 * overlays the initials and fades in on top, so a slow avatar never shows an
 * empty grey circle or pops in after the row has already settled. Failed
 * images leave the initials underneath untouched.
 */
export const InitialsAvatar = memo(
  forwardRef<ComponentRef<typeof View>, InitialsAvatarProps>(function InitialsAvatar(
    {
      title,
      colorKey,
      size,
      radius,
      uri,
      headers,
      priority = "normal",
      transition = 160,
      onError,
      style,
    },
    ref,
  ) {
  useThemeVersion();
    const [failedUri, setFailedUri] = useState<string | null>(null);

    useEffect(() => {
      setFailedUri(null);
    }, [uri]);

    const handleError = useCallback(() => {
      if (uri) setFailedUri(uri);
      onError?.();
    }, [onError, uri]);

    const showPhoto = Boolean(uri) && failedUri !== uri;
    const radiusValue = radius ?? size / 2;
    const avatar = avatarColorsForKey(colorKey);

    return (
      <View
        ref={ref}
        style={[
          styles.wrap,
          {
            width: size,
            height: size,
            borderRadius: radiusValue,
            backgroundColor: avatar.backgroundColor,
          },
          style,
        ]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <AppText
          style={[
            styles.initials,
            {
              color: avatar.color,
              fontSize: size * 0.36,
              lineHeight: size * 0.44,
            },
          ]}
        >
          {initials(title)}
        </AppText>
        {showPhoto && uri ? (
          <Image
            source={headers ? { uri, headers } : { uri }}
            style={[styles.photo, { width: size, height: size }]}
            contentFit="cover"
            transition={transition}
            cachePolicy="memory-disk"
            recyclingKey={uri}
            priority={priority}
            onError={handleError}
            accessibilityIgnoresInvertColors
          />
        ) : null}
      </View>
    );
  }),
);

const styles = createStyles(() => ({
  wrap: {
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  initials: {
    fontFamily: fonts.uiMedium,
  },
  photo: {
    position: "absolute",
    top: 0,
    left: 0,
  },
}));
