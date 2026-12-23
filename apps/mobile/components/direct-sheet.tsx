//Co-created by ai DeepSeek V4.1 Flash 1017
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { useI18n } from "@/lib/i18n";
import { newChatErrorKey } from "@/lib/new-chat";
import { AppText } from "./ui/app-text";
import { Button } from "./ui/button";
import { Field } from "./ui/field";
import { Sheet } from "./ui/sheet";

/**
 * Start (or reopen) a 1:1 ppipac room by username.
 *
 * Local rooms are text-only and never leave the instance, so the sheet says so
 * instead of offering attachments the server would reject. Reused as the
 * "New ppipac chat" quick action inside the unified New chat screen.
 */
export function DirectSheet({
  visible,
  onClose,
  onOpen,
  title,
}: {
  visible: boolean;
  onClose: () => void;
  onOpen: (username: string) => Promise<void>;
  title?: string;
}) {
  const { t } = useI18n();
  const [username, setUsername] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const name = username.trim();
    if (!name || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onOpen(name);
      setUsername("");
      onClose();
    } catch (cause) {
      const mapped = t(newChatErrorKey(cause));
      setError(
        mapped === t("newChat.errGeneric") &&
          cause instanceof Error &&
          cause.message
          ? cause.message
          : mapped,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible={visible} onClose={onClose} maxHeightRatio={0.6}>
      <View style={styles.body}>
        <AppText variant="section">{title ?? t("chat.newDirect")}</AppText>
        <Field
          label={t("chat.directPlaceholder")}
          hint={t("chat.directHint")}
          error={error}
          value={username}
          onChangeText={(value) => {
            setUsername(value);
            setError(null);
          }}
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={64}
          editable={!busy}
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
        />
        <Button
          variant="signal"
          loading={busy}
          disabled={busy || username.trim().length === 0}
          onPress={() => void submit()}
        >
          {busy ? t("chat.directStarting") : t("chat.directStart")}
        </Button>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: 10 },
});
