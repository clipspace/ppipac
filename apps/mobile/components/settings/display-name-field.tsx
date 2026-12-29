import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { AppText } from "@/components/ui/app-text";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { describeError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import {
  DISPLAY_NAME_MAX,
  displayNameFailure,
  displayNameInput,
  displayNameTooLong,
  supportsDisplayName,
} from "@/lib/profile-name";

/** The name other people on this server see; the login name never changes. */
export function DisplayNameField() {
  const auth = useAuth();
  const { t } = useI18n();
  const saved = auth.user?.display_name ?? "";
  const [text, setText] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savedRef = useRef(saved);

  // A change from another device fills the field unless it is being edited.
  useEffect(() => {
    const previous = savedRef.current;
    savedRef.current = saved;
    setText((current) => (current === previous ? saved : current));
  }, [saved]);

  if (!supportsDisplayName(auth.user)) {
    return (
      <AppText variant="meta">{t("settings.account.displayNameUpdate")}</AppText>
    );
  }

  const tooLong = displayNameTooLong(text);
  const next = displayNameInput(text);
  const unchanged = next === (saved || null);

  async function save() {
    if (busy || tooLong || unchanged) return;
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      const name = await auth.changeDisplayName(next);
      setText(name ?? "");
      setDone(true);
    } catch (cause) {
      const failure = displayNameFailure(cause);
      setError(
        failure === "invalid"
          ? t("settings.account.displayNameInvalid", { max: DISPLAY_NAME_MAX })
          : failure === "reserved"
            ? t("settings.account.displayNameReserved")
            : failure === "unsupported"
              ? t("settings.account.displayNameUpdate")
              : describeError(cause),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.body}>
      <Field
        appearance="filled"
        label={t("settings.account.displayName")}
        hint={t("settings.account.displayNameHint")}
        placeholder={auth.user?.username}
        value={text}
        onChangeText={(value) => {
          setText(value);
          setDone(false);
          setError(null);
        }}
        error={
          tooLong
            ? t("settings.account.displayNameInvalid", { max: DISPLAY_NAME_MAX })
            : error
        }
        autoCapitalize="words"
        autoCorrect={false}
        editable={!busy}
        returnKeyType="done"
        onSubmitEditing={() => void save()}
      />
      <Button
        onPress={() => void save()}
        disabled={busy || tooLong || unchanged}
        loading={busy}
      >
        {t("settings.account.displayNameSave")}
      </Button>
      {done ? (
        <AppText variant="meta" accessibilityLiveRegion="polite">
          {t("settings.account.displayNameSaved")}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ body: { gap: 10, paddingTop: 4 } });
