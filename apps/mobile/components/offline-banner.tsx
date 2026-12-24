import { useCallback, useState } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";

import { offlineBanner } from "@/lib/offline";
import { useI18n } from "@/lib/i18n";
import { useThemeVersion, colors } from "@/lib/theme";
import { useOffline } from "@/lib/use-offline";
import { TextButton } from "./ui/button";
import { Notice } from "./ui/notice";

/**
 * One calm line while the server cannot be reached.
 *
 * It is derived from request outcomes, so it disappears by itself the moment
 * anything succeeds — including the retry below. It deliberately says nothing
 * about why (plane, DNS, server restart); the surfaces that need a reason say
 * it where the action was attempted, with `offlineCopy`.
 */
export function OfflineBanner({ style }: { style?: StyleProp<ViewStyle> }) {
  useThemeVersion();
  const { t } = useI18n();
  const { offline, lastContactAt, retry } = useOffline();
  const [checking, setChecking] = useState(false);

  const check = useCallback(() => {
    setChecking(true);
    void retry().finally(() => setChecking(false));
  }, [retry]);

  if (!offline) return null;

  return (
    <View style={style}>
      <Notice
        tone="offline"
        action={
          <TextButton
            onPress={check}
            disabled={checking}
            color={colors.ink}
            accessibilityLabel={t("offline.tryAgainA11y")}
          >
            {checking ? t("offline.checking") : t("common.retry")}
          </TextButton>
        }
      >
        {offlineBanner(lastContactAt)}
      </Notice>
    </View>
  );
}
