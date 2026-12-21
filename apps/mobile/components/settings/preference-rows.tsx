import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Switch, TextInput, View } from "react-native";
import {
  isPreferencePending,
  type PreferenceKey,
  type PreferenceValue,
  type UserPreferences,
} from "@ppipac/contracts";

import { AppText } from "@/components/ui/app-text";
import { Segmented } from "@/components/ui/field";
import {
  clampAutoLockMinutes,
  hasPreferenceHint,
  PREFERENCE_GROUPS,
  PREFERENCE_OPTIONS,
  preferenceControl,
  preferenceDisabledByIncognito,
  type PreferenceGroupId,
  type PreferenceOptionValue,
} from "@/lib/preferences";
import { useI18n } from "@/lib/i18n";
import { selection, tapLight } from "@/lib/haptics";
import { colors, fonts, radius } from "@/lib/theme";

interface ControlProps {
  preferences: UserPreferences;
  savingKeys: readonly PreferenceKey[];
  onSave: (key: PreferenceKey, value: PreferenceValue) => void;
}

interface RowProps extends ControlProps {
  prefKey: PreferenceKey;
}

interface GroupProps extends ControlProps {
  id: PreferenceGroupId;
  labelled?: boolean;
}

/** −/+ around a numeric field; committing clamps to the server's range. */
function AutoLockStepper({
  value,
  label,
  disabled,
  onChange,
}: {
  value: number;
  label: string;
  disabled: boolean;
  onChange: (next: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  function commit(raw: string) {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const next = clampAutoLockMinutes(parsed);
    setDraft(String(next));
    if (next !== value) onChange(next);
  }

  return (
    <View style={styles.stepper}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label} −`}
        disabled={disabled}
        onPress={() => {
          tapLight();
          commit(String(value - 15));
        }}
        style={({ pressed }) => [
          styles.stepperButton,
          pressed ? styles.pressed : null,
          disabled ? styles.dimmed : null,
        ]}
      >
        <AppText variant="body">−</AppText>
      </Pressable>
      <TextInput
        accessibilityLabel={label}
        value={draft}
        onChangeText={setDraft}
        onBlur={() => commit(draft)}
        onSubmitEditing={() => commit(draft)}
        keyboardType="number-pad"
        returnKeyType="done"
        editable={!disabled}
        selectionColor={colors.signal}
        style={styles.stepperInput}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label} +`}
        disabled={disabled}
        onPress={() => {
          tapLight();
          commit(String(value + 15));
        }}
        style={({ pressed }) => [
          styles.stepperButton,
          pressed ? styles.pressed : null,
          disabled ? styles.dimmed : null,
        ]}
      >
        <AppText variant="body">+</AppText>
      </Pressable>
    </View>
  );
}

/** One preference, drawn with the control the contract asks for. */
export function PreferenceRow({
  prefKey,
  preferences,
  savingKeys,
  onSave,
}: RowProps) {
  const { t } = useI18n();
  const value = preferences[prefKey];
  const label = t(`prefs.${prefKey}`);
  const hint = hasPreferenceHint(prefKey) ? t(`prefs.${prefKey}.hint`) : null;
  const gated = preferenceDisabledByIncognito(preferences, prefKey);
  const pending = isPreferencePending(prefKey);
  const disabled = gated || pending || savingKeys.includes(prefKey);
  const control = preferenceControl(prefKey);
  // Custom-rendered preferences (the emoji palette editor in Appearance) do
  // not have a generic row.
  if (control === "custom") return null;

  const copy = (
    <View style={styles.preferenceCopy}>
      <View style={styles.preferenceLabelRow}>
        <AppText variant="body" color={gated ? colors.moss : undefined}>
          {label}
        </AppText>
        {pending ? (
          <AppText variant="micro" color={colors.moss}>
            0.5.0
          </AppText>
        ) : null}
      </View>
      {hint ? (
        <AppText variant="micro" color={colors.moss}>
          {hint}
        </AppText>
      ) : null}
      {gated ? (
        <AppText variant="micro" color={colors.signal}>
          {t("prefs.incognitoGating")}
        </AppText>
      ) : null}
    </View>
  );

  if (control === "switch") {
    return (
      <View style={styles.preferenceRow}>
        {copy}
        <Switch
          accessibilityLabel={label}
          value={value === true}
          onValueChange={(next) => {
            selection();
            onSave(prefKey, next);
          }}
          disabled={disabled}
          trackColor={{ false: colors.wash, true: colors.signal }}
          thumbColor={colors.ink}
          ios_backgroundColor={colors.wash}
        />
      </View>
    );
  }

  if (control === "choice") {
    const options = PREFERENCE_OPTIONS[prefKey] ?? [];
    const selected = (
      typeof value === "string" ? value : ""
    ) as PreferenceOptionValue;
    return (
      <View style={styles.preference}>
        {copy}
        <Segmented
          label={label}
          value={selected}
          disabled={disabled}
          options={options.map((option) => ({
            value: option,
            label: t(`prefs.option.${option}`),
          }))}
          onChange={(next) => onSave(prefKey, next)}
        />
      </View>
    );
  }

  return (
    <View style={styles.preference}>
      {copy}
      <AutoLockStepper
        label={label}
        value={typeof value === "number" ? value : 15}
        disabled={disabled}
        onChange={(next) => onSave(prefKey, next)}
      />
    </View>
  );
}

/**
 * A whole preference group. `labelled` is off when the cluster title already
 * names the group, so "Notifications" is not printed twice.
 */
export function PreferenceGroupRows({
  id,
  labelled = true,
  preferences,
  savingKeys,
  onSave,
}: GroupProps) {
  const { t } = useI18n();
  const group = PREFERENCE_GROUPS.find((entry) => entry.id === id);
  if (!group) return null;
  return (
    <View style={styles.preferenceGroup}>
      {labelled ? (
        <AppText variant="label">{t(`prefs.group.${group.id}`)}</AppText>
      ) : null}
      {group.keys
        .filter((key) => preferenceControl(key) !== "custom")
        .map((key) => (
          <PreferenceRow
            key={key}
            prefKey={key}
            preferences={preferences}
            savingKeys={savingKeys}
            onSave={onSave}
          />
        ))}
    </View>
  );
}

const styles = StyleSheet.create({
  preferenceGroup: { gap: 10, paddingTop: 4 },
  preference: { gap: 6 },
  preferenceRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  preferenceCopy: { flex: 1, gap: 2 },
  preferenceLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
  },
  stepper: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    alignSelf: "flex-start",
  },
  stepperButton: {
    minWidth: 40,
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.edge,
    borderRadius: radius.control,
  },
  stepperInput: {
    minWidth: 64,
    minHeight: 40,
    textAlign: "center",
    borderWidth: 1,
    borderColor: colors.edge,
    borderRadius: radius.control,
    color: colors.ink,
    fontFamily: fonts.ui,
    fontSize: 15,
  },
  pressed: { opacity: 0.7 },
  dimmed: { opacity: 0.4 },
});
