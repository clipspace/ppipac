import { useEffect, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";

import type { ChatSource, PollCreate } from "@/lib/types";
import {
  POLL_EXPIRY_CHOICES,
  expiryIso,
  validatePollDraft,
  type PollExpiryChoice,
} from "@/lib/beta";
import { pollComposerPresentation } from "@/lib/poll-composer";
import { colors, fonts, layout, radius } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { Button, IconButton, TextButton } from "./ui/button";
import { Field } from "./ui/field";
import { Icon } from "./ui/icons";
import { Notice } from "./ui/notice";
import { Rule } from "./ui/rule";
import { Sheet } from "./ui/sheet";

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
      setError(validated.error);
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
        expires_at: expiryIso(expiry),
      });
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The poll was not created.");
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
          Create poll
        </Button>
      }
    >
      <View style={styles.content}>
        <View style={styles.header}>
          <View style={styles.headerBody}>
            <AppText variant="section">New poll</AppText>
            <AppText variant="micro">{view.subtitle}</AppText>
          </View>
          <TextButton onPress={onClose} color={colors.moss}>
            Cancel
          </TextButton>
        </View>

        {error ? <Notice tone="danger">{error}</Notice> : null}
        <Rule />

        <Field
          label="Question"
          value={question}
          onChangeText={setQuestion}
          placeholder="What should the group decide?"
          maxLength={500}
          multiline
          autoFocus
          editable={!busy}
        />

        <View style={styles.options}>
          <AppText variant="label">Options · 2 to 10</AppText>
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
              Add option
            </TextButton>
          ) : null}
        </View>

        <Rule />

        <Toggle
          label="Allow multiple choices"
          value={multiple}
          onChange={setMultiple}
        />
        {view.showAudienceOptions ? (
          <View style={styles.audience}>
            <AppText variant="label">Who can see votes</AppText>
            <View style={styles.expiryChoices}>
              <Pressable
                onPress={() => setAnonymous(false)}
                accessibilityRole="radio"
                accessibilityState={{ checked: !anonymous }}
                accessibilityLabel="Public · everyone sees who voted"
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
                  Visible to everyone
                </AppText>
              </Pressable>
              <Pressable
                onPress={() => setAnonymous(true)}
                accessibilityRole="radio"
                accessibilityState={{ checked: anonymous }}
                accessibilityLabel="Anonymous · votes hidden from everyone, including you"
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
                  Anonymous
                </AppText>
              </Pressable>
            </View>
            <AppText variant="micro" color={colors.muted}>
              {anonymous
                ? "Votes are hidden from everyone, including you."
                : "Everyone can see who voted for what."}
            </AppText>
          </View>
        ) : null}

        {view.showExpiryOptions ? (
          <View style={styles.expiry}>
            <AppText variant="label">Closes</AppText>
            <View style={styles.expiryChoices}>
              {POLL_EXPIRY_CHOICES.map((choice) => {
                const active = expiry === choice.value;
                return (
                  <Pressable
                    key={choice.value}
                    onPress={() => setExpiry(choice.value)}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: active }}
                    accessibilityLabel={choice.label}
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
                      {choice.label}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}

        <AppText variant="micro" color={colors.moss}>
          {view.note}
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
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.optionRow}>
      <AppText variant="label" style={styles.optionIndex}>
        {index + 1}.
      </AppText>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={index === 0 ? "First option" : "Another option"}
        placeholderTextColor={colors.moss}
        selectionColor={colors.signal}
        maxLength={200}
        editable={editable}
        autoFocus={autoFocus}
        accessibilityLabel={`Option ${index + 1}`}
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
          label={`Remove option ${index + 1}`}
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
