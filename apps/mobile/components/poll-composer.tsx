import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import type { ChatSource, PollCreate } from "@/lib/types";
import {
  POLL_EXPIRY_CHOICES,
  expiryIso,
  sourceLabel,
  validatePollDraft,
  type PollExpiryChoice,
} from "@/lib/beta";
import { colors, layout } from "@/lib/theme";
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
  native: boolean;
  onClose: () => void;
  onSubmit: (poll: PollCreate) => Promise<void>;
}

export function PollComposer({
  visible,
  source,
  native,
  onClose,
  onSubmit,
}: PollComposerProps) {
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState<string[]>(["", ""]);
  const [multiple, setMultiple] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const [expiry, setExpiry] = useState<PollExpiryChoice>("none");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setQuestion("");
    setOptions(["", ""]);
    setMultiple(false);
    setAnonymous(false);
    setExpiry("none");
    setBusy(false);
    setError(null);
  }, [visible]);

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
    <Sheet visible={visible} onClose={onClose} maxHeightRatio={0.9}>
      <View style={styles.content}>
        <View style={styles.header}>
          <View style={styles.headerBody}>
            <AppText variant="section">New poll</AppText>
            <AppText variant="micro">
              {native ? "Native poll on " : "Local ppipac poll on "}
              {sourceLabel(source)}
            </AppText>
          </View>
          <TextButton onPress={onClose} color={colors.moss}>
            Cancel
          </TextButton>
        </View>
        <Rule />

        <Field
          label="Question"
          value={question}
          onChangeText={setQuestion}
          placeholder="What should the group decide?"
          maxLength={500}
          multiline
          editable={!busy}
        />

        <View style={styles.options}>
          <AppText variant="label">Options · 2 to 10</AppText>
          {options.map((option, index) => (
            <View key={index} style={styles.optionRow}>
              <Field
                label={`Option ${index + 1}`}
                value={option}
                onChangeText={(value) =>
                  setOptions((current) =>
                    current.map((item, itemIndex) => (itemIndex === index ? value : item)),
                  )
                }
                placeholder={index === 0 ? "First option" : "Another option"}
                maxLength={200}
                editable={!busy}
                style={styles.optionField}
              />
              {options.length > 2 ? (
                <IconButton
                  icon="close"
                  label={`Remove option ${index + 1}`}
                  size={15}
                  color={colors.moss}
                  onPress={() =>
                    setOptions((current) => current.filter((_, itemIndex) => itemIndex !== index))
                  }
                />
              ) : null}
            </View>
          ))}
          {options.length < 10 ? (
            <TextButton
              onPress={() => setOptions((current) => [...current, ""])}
              color={colors.moss}
            >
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
        <Toggle
          label="Anonymous · hide who voted"
          value={anonymous}
          onChange={setAnonymous}
        />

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

        <AppText variant="micro" color={colors.moss}>
          {native
            ? "The poll is created on the network. Votes happen there; a bot cannot vote on your behalf."
            : "Votes are stored in ppipac. The bridge posts a readable summary to the chat, and results stay editable here."}
        </AppText>

        {error ? <Notice tone="danger">{error}</Notice> : null}

        <Button variant="signal" onPress={() => void submit()} loading={busy}>
          Create poll
        </Button>
      </View>
    </Sheet>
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
  options: { gap: 8 },
  optionRow: { flexDirection: "row", alignItems: "flex-end", gap: 4 },
  optionField: { flex: 1 },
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
    borderRadius: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  checkboxOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  expiry: { gap: 6 },
  expiryChoices: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  expiryChip: {
    minHeight: 32,
    justifyContent: "center",
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: colors.edge,
    borderRadius: 2,
  },
  expiryChipActive: { backgroundColor: colors.ink, borderColor: colors.ink },
});
