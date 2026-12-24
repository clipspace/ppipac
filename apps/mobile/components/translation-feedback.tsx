//Co-created by ai DeepSeek V4.1 Flash 1017
import { useMemo, useState } from "react";
import { Linking, StyleSheet, View } from "react-native";
import Constants from "expo-constants";

import { AppText } from "./ui/app-text";
import { Button, TextButton } from "./ui/button";
import { Field } from "./ui/field";
import { Sheet } from "./ui/sheet";
import {
  buildTranslationIssueUrl,
  TRANSLATION_KEYS,
  useI18n,
  type TranslationKey,
} from "@/lib/i18n";
import { createStyles, useThemeVersion, colors } from "@/lib/theme";

const APP_VERSION = Constants.expoConfig?.version ?? "0.1.0";

/**
 * Opens a sheet with the current string and a suggestion box. The GitHub link
 * is a plain URL; nothing leaves the device until the issue is submitted there.
 */
export function TranslationFeedback({
  translationKey = "settings.title",
}: {
  translationKey?: TranslationKey;
}) {
  useThemeVersion();
  const { locale, t } = useI18n();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState<string>(translationKey);
  const [suggested, setSuggested] = useState("");

  const resolvedKey = useMemo<TranslationKey>(() => {
    return (TRANSLATION_KEYS as string[]).includes(key)
      ? (key as TranslationKey)
      : translationKey;
  }, [key, translationKey]);

  const current = t(resolvedKey);
  const url = buildTranslationIssueUrl({
    locale,
    key: resolvedKey,
    current,
    suggested,
    app: "mobile",
    version: APP_VERSION,
  });

  return (
    <>
      <TextButton onPress={() => setOpen(true)}>
        {t("common.suggestBetterTranslation")}
      </TextButton>

      <Sheet visible={open} onClose={() => setOpen(false)}>
        <View style={styles.body}>
          <AppText variant="title">{t("feedback.title")}</AppText>
          <AppText variant="meta" color={colors.moss}>
            {t("feedback.description")}
          </AppText>

          <Field
            label={t("feedback.key")}
            value={key}
            onChangeText={setKey}
            autoCapitalize="none"
            autoCorrect={false}
          />

          <View style={styles.block}>
            <AppText variant="label">{t("common.currentText")}</AppText>
            <AppText variant="body" style={styles.current}>
              {current || "—"}
            </AppText>
          </View>

          <Field
            label={t("common.suggestedTranslation")}
            value={suggested}
            onChangeText={setSuggested}
            placeholder={t("feedback.suggestedPlaceholder")}
            multiline
          />

          <AppText variant="micro" color={colors.moss}>
            {t("common.githubIssueNote")}
          </AppText>

          <Button
            variant="solid"
            onPress={() => {
              void Linking.openURL(url).catch(() => {});
              setOpen(false);
            }}
          >
            {t("feedback.open")}
          </Button>
          <TextButton onPress={() => setOpen(false)}>
            {t("common.cancel")}
          </TextButton>
        </View>
      </Sheet>
    </>
  );
}

const styles = createStyles(() => ({
  body: { gap: 14, paddingHorizontal: 20 },
  block: { gap: 4 },
  current: {
    borderWidth: 1,
    borderColor: colors.edge,
    backgroundColor: colors.paperSunk ?? colors.paper,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
}));
