//Co-created by ai DeepSeek V4.1 Flash 1017
import { useState } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";

import { useI18n, type Locale } from "@/lib/i18n";
import { createStyles, useThemeVersion, colors } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { TextButton } from "./ui/button";
import { Sheet } from "./ui/sheet";

/** A compact, wrapping language list that fits the settings column. */
export function LanguagePicker() {
  useThemeVersion();  const { locale, setLocale, locales, t } = useI18n();

  return (
    <View
      style={styles.wrap}
      accessibilityRole="radiogroup"
      accessibilityLabel={t("settings.interfaceLanguage")}
    >
      {locales.map((entry) => {
        const active = entry.code === locale;
        return (
          <Pressable
            key={entry.code}
            accessibilityRole="radio"
            accessibilityState={{ checked: active }}
            accessibilityLabel={entry.label}
            onPress={() => setLocale(entry.code as Locale)}
            style={({ pressed }) => [
              styles.option,
              active ? styles.active : null,
              pressed ? styles.pressed : null,
            ]}
          >
            <AppText variant="body" color={active ? colors.paper : colors.ink}>
              {entry.label}
            </AppText>
            {active ? (
              <AppText variant="micro" color={colors.paper}>
                ✓
              </AppText>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/** Compact trigger for auth screens: opens the same list in a sheet. */
export function LanguageSwitcher() {
  useThemeVersion();
  const { locale, locales, t } = useI18n();
  const [open, setOpen] = useState(false);
  const current = locales.find((entry) => entry.code === locale);

  return (
    <>
      <TextButton onPress={() => setOpen(true)}>
        {`${t("common.language")}: ${current?.label ?? "English"}`}
      </TextButton>
      <Sheet visible={open} onClose={() => setOpen(false)}>
        <View style={styles.sheetBody}>
          <AppText variant="title">{t("settings.interfaceLanguage")}</AppText>
          <AppText variant="meta" color={colors.moss}>
            {t("settings.languageHint")}
          </AppText>
          <LanguagePicker />
        </View>
      </Sheet>
    </>
  );
}

/** The repo link exists so a native speaker can open a prefilled issue. */
export function GitHubLink({ url, label }: { url: string; label: string }) {
  useThemeVersion();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      onPress={() => {
        void Linking.openURL(url).catch(() => {});
      }}
    >
      <AppText variant="meta" color={colors.ink}>
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = createStyles(() => ({
  wrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
    borderColor: colors.edge,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  active: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  pressed: { opacity: 0.7 },
  sheetBody: { gap: 14, paddingHorizontal: 20 },
}));
