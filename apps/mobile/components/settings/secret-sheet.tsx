import { useState } from "react";

import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { describeError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import {
  SECRET_MIN,
  isWrongCurrentSecret,
  secretFormError,
  type SecretKind,
} from "@/lib/secret-change";
import { colors } from "@/lib/theme";

/** Mount it only while open, so typed secrets never outlive the sheet. */
export function SecretSheet({
  kind,
  onClose,
  onChanged,
}: {
  kind: SecretKind;
  onClose: () => void;
  onChanged: () => void;
}) {
  const auth = useAuth();
  const { t } = useI18n();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const password = kind === "password";
  // Losing the secret that opens the vault loses the messages; a password that
  // only signs in does not deserve that warning.
  const opensVault = !password || auth.kekSource === "password";

  async function save() {
    if (busy) return;
    const problem = secretFormError(kind, next, repeat);
    if (problem) {
      setError(t(problem, { min: SECRET_MIN[kind] }));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await auth.changeSecret(kind, current, next);
      onChanged();
    } catch (cause) {
      setError(
        isWrongCurrentSecret(cause) ? t("secret.wrong") : describeError(cause),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible onClose={() => (busy ? undefined : onClose())}>
      <AppText variant="section">
        {t(password ? "secret.pwRow" : "secret.pinRow")}
      </AppText>
      <AppText variant="meta">
        {[
          password ? t("secret.others") : null,
          opensVault ? t("secret.forget") : null,
        ]
          .filter(Boolean)
          .join(" ")}
      </AppText>
      <Field
        label={t(password ? "secret.curPw" : "secret.curPin")}
        value={current}
        onChangeText={setCurrent}
        secureTextEntry
        autoCapitalize="none"
        autoFocus
        editable={!busy}
      />
      <Field
        label={t(password ? "secret.newPw" : "secret.newPin")}
        value={next}
        onChangeText={setNext}
        secureTextEntry
        autoCapitalize="none"
        editable={!busy}
      />
      <Field
        label={t("secret.repeat")}
        value={repeat}
        onChangeText={setRepeat}
        secureTextEntry
        autoCapitalize="none"
        editable={!busy}
        returnKeyType="done"
        onSubmitEditing={() => void save()}
        error={error}
      />
      <Button
        variant="signal"
        onPress={() => void save()}
        loading={busy}
        disabled={!current || !next || !repeat}
      >
        {t(password ? "secret.pwRow" : "secret.pinRow")}
      </Button>
      <TextButton color={colors.moss} disabled={busy} onPress={onClose}>
        {t("common.cancel")}
      </TextButton>
    </Sheet>
  );
}
