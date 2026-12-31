import { useEffect, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";

import type { ChatSource, PollCreate } from "@/lib/types";
import {
  POLL_EXPIRY_CHOICES,
  expiryIso,
  sourceLabel,
  validatePollDraft,
  type PollExpiryChoice,
} from "@/lib/beta";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import { pollComposerPresentation } from "@/lib/poll-composer";
import { colors, fonts, layout, radius } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { Button, IconButton, TextButton } from "./ui/button";
import { Field } from "./ui/field";
import { Icon } from "./ui/icons";
import { Notice } from "./ui/notice";
import { Rule } from "./ui/rule";
import { Sheet } from "./ui/sheet";

const POLL_EXPIRY_LABEL_KEYS: Record<PollExpiryChoice, TranslationKey> = {
  none: "poll.expiry.none",
  "1h": "poll.expiry.1h",
  "1d": "poll.expiry.1d",
  "3d": "poll.expiry.3d",
  "7d": "poll.expiry.7d",
};

const POLL_ERROR_KEYS: Record<string, TranslationKey> = {
  "A poll needs a question.": "poll.errorQuestionRequired",
  "Keep the question under 500 characters.": "poll.errorQuestionTooLong",
  "Add at least two options.": "poll.errorMinOptions",
  "A poll can have at most ten options.": "poll.errorMaxOptions",
  "Each option must be different.": "poll.errorDuplicateOptions",
  "Keep each option under 200 characters.": "poll.errorOptionTooLong",
};

interface PollComposerProps {
  visible: boolean;
  source: ChatSource;
  /** Server-resolved: a poll created here goes to the network as a native poll. */
  nativePolls: boolean;
  onClose: () => void;
  onSubmit: (poll: PollCreate) => Promise<void>;
}

export function PollComposer({
  visible,
  source,
  nativePolls,
  onClose,
  onSubmit,
}: PollComposerProps) {
  const { t } = useI18n();
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState<string[]>(["", ""]);
  const [multiple, setMultiple] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const [expiry, setExpiry] = useState<PollExpiryChoice>("none");
  const [focusOption, setFocusOption] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The server decides native vs local (including the single-account fallback
  // for legacy chats); the sheet only mirrors that decision.
  const view = pollComposerPresentation(nativePolls, source);
  const pollSource = sourceLabel(source);
  const subtitle = view.native
    ? t("poll.subtitleNative", { source: pollSource })
    : t("poll.subtitleLocal", { source: pollSource });
  const note = view.native ? t("poll.noteNative") : t("poll.noteLocal");

  useEffect(() => {
    if (!visible) return;
    setQuestion("");
    setOptions(["", ""]);
    setMultiple(false);
    setAnonymous(view.defaultAnonymous);
    setExpiry("none");
    setFocusOption(null);
    setBusy(false);
    setError(null);
  }, [visible, view.defaultAnonymous]);

  function updateOption(index: number, value: string) {
    setOptions((current) =>
      current.map((item, itemIndex) => (itemIndex === index ? value : item)),
    );
  }

  function addOption() {
    setFocusOption(options.length);
    setOptions((current) => [...current, ""]);
  }

  function removeOption(index: number) {
    setOptions((current) => current.filter((_, itemIndex) => itemIndex !== index));
    setFocusOption(null);
  }

  async function submit() {
    const validated = validatePollDraft({
      question,
      options,
      multiple,
      anonymous,
      expires: expiry,
    });
    if (!validated.ok) {
      const key = POLL_ERROR_KEYS[validated.error];
      setError(key ? t(key) : validated.error);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit({
        question: validated.question,
        options: validated.options,
        multiple,
        anonymous,
        // Sources without a wire expiry field (WhatsApp/Matrix native) never
        // send an expiry at all; others keep the existing null/date shape.
        ...(view.showExpiryOptions ? { expires_at: expiryIso(expiry) } : {}),
      });
      onClose();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("poll.createFailed"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      maxHeightRatio={0.9}
      footer={
        <Button variant="signal" onPress={() => void submit()} loading={busy}>
          {t("poll.create")}
        </Button>
      }
    >
      <View style={styles.content}>
        <View style={styles.header}>
          <View style={styles.headerBody}>
            <AppText variant="section">{t("poll.title")}</AppText>
            <AppText variant="micro">{subtitle}</AppText>
          </View>
          <TextButton onPress={onClose} color={colors.moss}>
            {t("common.cancel")}
          </TextButton>
        </View>

        {error ? <Notice tone="danger">{error}</Notice> : null}
        <Rule />

        <Field
          label={t("poll.question")}
          value={question}
          onChangeText={setQuestion}
          placeholder={t("poll.questionPlaceholder")}
          maxLength={500}
          multiline
          autoFocus
          editable={!busy}
        />

        <View style={styles.options}>
          <AppText variant="label">{t("poll.optionsLabel")}</AppText>
          {options.map((option, index) => (
            <OptionRow
              key={index}
              index={index}
              value={option}
              onChangeText={(value) => updateOption(index, value)}
              onRemove={options.length > 2 ? () => removeOption(index) : undefined}
              autoFocus={focusOption === index}
              editable={!busy}
            />
          ))}
          {options.length < 10 ? (
            <TextButton onPress={addOption} color={colors.moss}>
              {t("poll.addOption")}
            </TextButton>
          ) : null}
        </View>

        <Rule />

        <Toggle
          label={t("poll.allowMultiple")}
          value={multiple}
          onChange={setMultiple}
        />
        {view.showAudienceOptions ? (
          <View style={styles.audience}>
            <AppText variant="label">{t("poll.whoCanSee")}</AppText>
            <View style={styles.expiryChoices}>
              <Pressable
                onPress={() => setAnonymous(false)}
                accessibilityRole="radio"
                accessibilityState={{ checked: !anonymous }}
                accessibilityLabel={t("poll.publicA11y")}
                style={({ pressed }) => [
                  styles.expiryChip,
                  !anonymous ? styles.expiryChipActive : null,
                  pressed ? { opacity: 0.7 } : null,
                ]}
              >
                <AppText
                  variant="micro"
                  color={!anonymous ? colors.paper : colors.ink}
                >
                  {t("poll.public")}
                </AppText>
              </Pressable>
              <Pressable
                onPress={() => setAnonymous(true)}
                accessibilityRole="radio"
                accessibilityState={{ checked: anonymous }}
                accessibilityLabel={t("poll.anonymousA11y")}
                style={({ pressed }) => [
                  styles.expiryChip,
                  anonymous ? styles.expiryChipActive : null,
                  pressed ? { opacity: 0.7 } : null,
                ]}
              >
                <AppText
                  variant="micro"
                  color={anonymous ? colors.paper : colors.ink}
                >
                  {t("poll.anonymous")}
                </AppText>
              </Pressable>
            </View>
            <AppText variant="micro" color={colors.muted}>
              {anonymous ? t("poll.anonymousNote") : t("poll.publicNote")}
            </AppText>
          </View>
        ) : null}

        {view.showExpiryOptions ? (
          <View style={styles.expiry}>
            <AppText variant="label">{t("poll.closes")}</AppText>
            <View style={styles.expiryChoices}>
              {POLL_EXPIRY_CHOICES.map((choice) => {
                const active = expiry === choice.value;
                const label = t(POLL_EXPIRY_LABEL_KEYS[choice.value]);
                return (
                  <Pressable
                    key={choice.value}
                    onPress={() => setExpiry(choice.value)}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: active }}
                    accessibilityLabel={label}
                    style={({ pressed }) => [
                      styles.expiryChip,
                      active ? styles.expiryChipActive : null,
                      pressed ? { opacity: 0.7 } : null,
                    ]}
                  >
                    <AppText
                      variant="micro"
                      color={active ? colors.paper : colors.ink}
                    >
                      {label}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}

        <AppText variant="micro" color={colors.moss}>
          {note}
        </AppText>
      </View>
    </Sheet>
  );
}

function OptionRow({
  index,
  value,
  onChangeText,
  onRemove,
  autoFocus,
  editable,
}: {
  index: number;
  value: string;
  onChangeText: (value: string) => void;
  onRemove?: () => void;
  autoFocus: boolean;
  editable: boolean;
}) {
  const { t } = useI18n();
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.optionRow}>
      <AppText variant="label" style={styles.optionIndex}>
        {index + 1}.
      </AppText>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={
          index === 0 ? t("poll.firstOption") : t("poll.anotherOption")
        }
        placeholderTextColor={colors.moss}
        selectionColor={colors.signal}
        maxLength={200}
        editable={editable}
        autoFocus={autoFocus}
        accessibilityLabel={t("poll.optionA11y", { index: index + 1 })}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[
          styles.optionInput,
          { borderBottomColor: focused ? colors.signal : colors.edge },
        ]}
      />
      {onRemove ? (
        <IconButton
          icon="close"
          label={t("poll.removeOptionA11y", { index: index + 1 })}
          size={15}
          color={colors.moss}
          onPress={onRemove}
          disabled={!editable}
        />
      ) : (
        <View style={styles.optionAction} />
      )}
    </View>
  );
}

function Toggle({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <Pressable
      onPress={() => onChange(!value)}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: value }}
      accessibilityLabel={label}
      style={({ pressed }) => [styles.toggle, pressed ? { opacity: 0.7 } : null]}
    >
      <View style={[styles.checkbox, value ? styles.checkboxOn : null]}>
        {value ? <Icon name="check" size={11} color={colors.paper} /> : null}
      </View>
      <AppText variant="body">{label}</AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { gap: 16 },
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
    paddingTop: 4,
  },
  headerBody: { flex: 1, gap: 2 },
  options: { gap: 4 },
  optionRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  optionIndex: { width: 20, textAlign: "right" },
  optionInput: {
    flex: 1,
    minHeight: layout.touch,
    borderBottomWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 0,
    color: colors.ink,
    fontFamily: fonts.ui,
    fontSize: 16,
    lineHeight: 22,
  },
  optionAction: { width: layout.touch, height: layout.touch },
  toggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    minHeight: layout.touch,
  },
  checkbox: {
    width: 16,
    height: 16,
    borderWidth: 1,
    borderColor: colors.edge,
    borderRadius: radius.compact,
    alignItems: "center",
    justifyContent: "center",
  },
  checkboxOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  audience: { gap: 6 },
  expiry: { gap: 6 },
  expiryChoices: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  expiryChip: {
    minHeight: 32,
    justifyContent: "center",
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: colors.edge,
    borderRadius: radius.pill,
  },
  expiryChipActive: { backgroundColor: colors.ink, borderColor: colors.ink },
});
