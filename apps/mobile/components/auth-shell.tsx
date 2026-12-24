import type { ReactNode } from "react";
import {
  Platform,
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { useKeyboardInset } from "@/lib/use-keyboard";
import { createStyles, useThemeVersion, colors, fonts } from "@/lib/theme";
import { KeyboardAvoider } from "./ui/keyboard-avoiding";
import { Screen } from "./ui/screen";
import { AppText } from "./ui/app-text";
import { Reveal } from "./ui/reveal";
import { Rule } from "./ui/rule";
import { LanguageSwitcher } from "./language-picker";

function ShellBlock({
  animate,
  delay,
  style,
  children,
}: {
  animate: boolean;
  delay?: number;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  useThemeVersion();
  // The unlock screen skips the entrance fade: while the OS biometric prompt
  // owns the window Reanimated frames may not advance, which would leave an
  // opacity-0 form behind a bare window. Plain views paint on the first frame.
  if (!animate) return <View style={style}>{children}</View>;
  return (
    <Reveal delay={delay} style={style}>
      {children}
    </Reveal>
  );
}

export function AuthShell({
  title,
  lede,
  children,
  aside,
  letterhead = true,
  animate = true,
}: {
  title: string;
  lede?: string;
  children: ReactNode;
  aside?: ReactNode;
  letterhead?: boolean;
  animate?: boolean;
}) {
  useThemeVersion();
  const { serverUrl } = useAuth();
  const { t } = useI18n();
  /** Android IME height; see lib/use-keyboard.ts. */
  const keyboardInset = useKeyboardInset();

  return (
    <Screen edges={["top", "bottom"]}>
      <KeyboardAvoider
        style={[
          styles.flex,
          Platform.OS === "android" && keyboardInset > 0
            ? { paddingBottom: keyboardInset }
            : null,
        ]}
        behavior="padding"
      >
        <ScrollView
          contentContainerStyle={[
            styles.content,
            Platform.OS === "android" && keyboardInset > 0
              ? { paddingBottom: 28 + keyboardInset }
              : null,
          ]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          showsVerticalScrollIndicator={false}
        >
          <ShellBlock animate={animate}>
            <AppText variant="display" style={styles.wordmark}>
              ppipac
            </AppText>
            {letterhead ? (
              <AppText variant="statement" style={styles.statement}>
                {t("common.appTagline")}
              </AppText>
            ) : null}
          </ShellBlock>

          <ShellBlock animate={animate} delay={40} style={styles.form}>
            <Rule />
            <View style={styles.formInner}>
              <AppText variant="title" style={styles.title}>
                {title}
              </AppText>
              {lede ? (
                <AppText variant="body" color={colors.moss} style={styles.lede}>
                  {lede}
                </AppText>
              ) : null}
              <View style={styles.fields}>{children}</View>
            </View>
          </ShellBlock>

          {aside ? (
            <ShellBlock animate={animate} delay={80} style={styles.aside}>
              <Rule />
              <View style={styles.asideInner}>{aside}</View>
            </ShellBlock>
          ) : null}

          <ShellBlock animate={animate} delay={120} style={styles.footer}>
            <AppText variant="micro">
              {t("common.noCloudAccount")} {t("common.noTelemetry")}{" "}
              {t("common.yourServer")}
            </AppText>
            <LanguageSwitcher />
            {serverUrl ? (
              <AppText variant="micro" color={colors.moss} numberOfLines={1}>
                {serverUrl}
              </AppText>
            ) : null}
          </ShellBlock>
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = createStyles(() => ({
  flex: { flex: 1 },
  content: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop: 22,
    paddingBottom: 28,
    justifyContent: "space-between",
    gap: 30,
  },
  wordmark: {
    fontFamily: fonts.family,
    fontWeight: "500",
    fontSize: 36,
    lineHeight: 44,
    letterSpacing: 0,
    color: colors.onSurface,
  },
  statement: { marginTop: 8, maxWidth: 320 },
  form: { gap: 20 },
  formInner: { gap: 8 },
  title: { marginTop: 4 },
  lede: { maxWidth: 340 },
  fields: { marginTop: 16, gap: 16 },
  aside: { gap: 14 },
  asideInner: { gap: 12 },
  footer: { gap: 4, paddingTop: 10 },
}));
