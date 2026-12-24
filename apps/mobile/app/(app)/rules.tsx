import { useCallback, useEffect, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import type {
  Chat,
  RuleAction,
  RuleActionSet,
  RuleCondition,
  RuleConditionGroup,
  RuleField,
  RuleOperator,
  RulePreviewResponse,
  RuleRun,
} from "@ppipac/contracts";
import type { Rule as RuleModel } from "@ppipac/contracts";

import { AppText } from "@/components/ui/app-text";
import { Button, IconButton, TextButton } from "@/components/ui/button";
import { useDialog } from "@/components/ui/dialog";
import { Field, Segmented } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Reveal } from "@/components/ui/reveal";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { api, describeError } from "@/lib/api";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import { useKeyboardInset } from "@/lib/use-keyboard";
import { createStyles, useThemeVersion, colors, fonts, radius } from "@/lib/theme";

const FIELDS: { value: RuleField; labelKey: TranslationKey }[] = [
  { value: "source", labelKey: "rules.field.source" },
  { value: "account_id", labelKey: "rules.field.account_id" },
  { value: "chat_id", labelKey: "rules.field.chat_id" },
  { value: "sender", labelKey: "rules.field.sender" },
  { value: "text", labelKey: "rules.field.text" },
  { value: "kind", labelKey: "rules.field.kind" },
  { value: "has_media", labelKey: "rules.field.has_media" },
  { value: "is_group", labelKey: "rules.field.is_group" },
  { value: "time_window", labelKey: "rules.field.time_window" },
];

const OPERATORS: { value: RuleOperator; labelKey: TranslationKey }[] = [
  { value: "eq", labelKey: "rules.op.eq" },
  { value: "neq", labelKey: "rules.op.neq" },
  { value: "contains", labelKey: "rules.op.contains" },
  { value: "prefix", labelKey: "rules.op.prefix" },
  { value: "in", labelKey: "rules.op.in" },
  { value: "gt", labelKey: "rules.op.gt" },
  { value: "lt", labelKey: "rules.op.lt" },
];

type ActionType = RuleAction["type"];

const ACTIONS: { value: ActionType; labelKey: TranslationKey }[] = [
  { value: "add_label", labelKey: "rules.action.add_label" },
  { value: "remove_label", labelKey: "rules.action.remove_label" },
  { value: "archive", labelKey: "rules.action.archive" },
  { value: "mute", labelKey: "rules.action.mute" },
  { value: "pin", labelKey: "rules.action.pin" },
  { value: "star", labelKey: "rules.action.star" },
  { value: "mark_read", labelKey: "rules.action.mark_read" },
  { value: "forward", labelKey: "rules.action.forward" },
  { value: "webhook", labelKey: "rules.action.webhook" },
  { value: "supersede", labelKey: "rules.action.supersede" },
];

interface ConditionDraft {
  field: RuleField;
  op: RuleOperator;
  value: string;
}

interface ActionDraft {
  type: ActionType;
  label: string;
  chat_id: string;
  url: string;
  secret: string;
}

interface BuilderState {
  id: string | null;
  name: string;
  enabled: boolean;
  mode: "all" | "any";
  conditions: ConditionDraft[];
  actions: ActionDraft[];
}

function emptyCondition(): ConditionDraft {
  return { field: "text", op: "contains", value: "" };
}

function emptyAction(): ActionDraft {
  return { type: "add_label", label: "", chat_id: "", url: "", secret: "" };
}

function emptyBuilder(): BuilderState {
  return {
    id: null,
    name: "",
    enabled: true,
    mode: "all",
    conditions: [emptyCondition()],
    actions: [emptyAction()],
  };
}

function isBooleanField(field: RuleField): boolean {
  return field === "has_media" || field === "is_group";
}

function booleanValue(condition: ConditionDraft): boolean {
  return condition.value === "true";
}

function conditionValue(condition: ConditionDraft): RuleCondition["value"] {
  if (isBooleanField(condition.field)) return booleanValue(condition);
  if (condition.op === "in") {
    return condition.value
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
  }
  return condition.value;
}

function draftGroup(builder: BuilderState): RuleConditionGroup {
  const conditions: RuleCondition[] = builder.conditions.map((condition) => ({
    field: condition.field,
    op: condition.op,
    value: conditionValue(condition),
  }));
  return builder.mode === "all"
    ? { version: 1, all: conditions }
    : { version: 1, any: conditions };
}

function draftActions(builder: BuilderState): RuleActionSet {
  const actions: RuleAction[] = builder.actions.map((action) => {
    switch (action.type) {
      case "add_label":
      case "remove_label":
      case "supersede":
        return { type: action.type, label: action.label.trim() };
      case "forward":
        return { type: action.type, chat_id: action.chat_id };
      case "webhook":
        return { type: action.type, url: action.url.trim(), secret: action.secret };
      default:
        return { type: action.type };
    }
  });
  return { version: 1, actions };
}

type TranslateFn = (key: TranslationKey, params?: Record<string, string | number>) => string;

function validate(builder: BuilderState, t: TranslateFn): string | null {
  if (!builder.name.trim()) return t("rules.err.nameRequired");
  if (builder.name.trim().length > 120) return t("rules.err.nameTooLong");
  if (builder.conditions.length === 0) return t("rules.err.conditionRequired");
  for (const condition of builder.conditions) {
    if (!isBooleanField(condition.field) && !condition.value.trim()) {
      return t("rules.err.conditionValueRequired");
    }
  }
  if (builder.actions.length === 0) return t("rules.err.actionRequired");
  for (const action of builder.actions) {
    if (
      (action.type === "add_label" ||
        action.type === "remove_label" ||
        action.type === "supersede") &&
      !action.label.trim()
    ) {
      return t("rules.err.labelRequired");
    }
    if (action.type === "forward" && !action.chat_id) {
      return t("rules.err.forwardDestination");
    }
    if (action.type === "webhook") {
      if (!/^https?:\/\//i.test(action.url.trim())) {
        return t("rules.err.webhookUrl");
      }
      if (action.secret.length < 16) {
        return t("rules.err.webhookSecret");
      }
    }
  }
  return null;
}

function describeCondition(condition: RuleCondition, t: TranslateFn): string {
  const fieldKey = `rules.field.${condition.field}` as TranslationKey;
  const field = t(fieldKey);
  const operatorKey = OPERATORS.find((entry) => entry.value === condition.op)?.labelKey;
  const operator = operatorKey ? t(operatorKey) : condition.op;
  const value = Array.isArray(condition.value)
    ? condition.value.join(", ")
    : String(condition.value);
  return `${field} ${operator} ${value}`;
}

function describeGroup(group: RuleConditionGroup, t: TranslateFn): string {
  const rows = group.all ?? group.any ?? [];
  const joiner = t(group.all ? "rules.group.allJoiner" : "rules.group.anyJoiner");
  const text = rows.map((condition) => describeCondition(condition, t)).join(joiner);
  return group.not ? t("rules.group.not", { text }) : text;
}

function describeAction(
  action: RuleAction,
  titles: Map<string, string>,
  t: TranslateFn,
): string {
  switch (action.type) {
    case "add_label":
      return t("rules.describe.labelAdd", { label: action.label });
    case "remove_label":
      return t("rules.describe.labelRemove", { label: action.label });
    case "forward":
      return t("rules.describe.forward", {
        title: titles.get(action.chat_id) ?? action.chat_id,
      });
    case "webhook":
      return t("rules.describe.webhook");
    case "supersede":
      return t("rules.describe.supersede", { label: action.label });
    default:
      return action.type.replaceAll("_", " ");
  }
}

function builderFromRule(rule: RuleModel): BuilderState {
  const group = rule.conditions;
  const conditions: ConditionDraft[] = (group.all ?? group.any ?? []).map((condition) => ({
    field: condition.field,
    op: condition.op,
    value: Array.isArray(condition.value)
      ? condition.value.map(String).join(", ")
      : String(condition.value),
  }));
  const actions: ActionDraft[] = rule.actions.actions.map((action) => {
    const draft = emptyAction();
    draft.type = action.type;
    if ("label" in action) draft.label = action.label;
    if ("chat_id" in action) draft.chat_id = action.chat_id;
    if ("url" in action) draft.url = action.url;
    if ("secret" in action) draft.secret = action.secret;
    return draft;
  });
  return {
    id: rule.id,
    name: rule.name,
    enabled: rule.enabled,
    mode: group.all ? "all" : "any",
    conditions: conditions.length > 0 ? conditions : [emptyCondition()],
    actions: actions.length > 0 ? actions : [emptyAction()],
  };
}

function ChipRow<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  useThemeVersion();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityLabel={label}
      contentContainerStyle={styles.chips}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityState={{ checked: active }}
            accessibilityLabel={option.label}
            onPress={() => onChange(option.value)}
            style={({ pressed }) => [
              styles.chip,
              active ? styles.chipActive : null,
              pressed ? { opacity: 0.7 } : null,
            ]}
          >
            <AppText
              variant="micro"
              color={active ? colors.paper : colors.ink}
            >
              {option.label}
            </AppText>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export default function RulesScreen() {
  useThemeVersion();
  const router = useRouter();
  const dialog = useDialog();
  const { t } = useI18n();
  /** Android needs the IME height by hand; see `useKeyboardInset`. */
  const keyboardInset = useKeyboardInset();
  const [rules, setRules] = useState<RuleModel[]>([]);
  const [chats, setChats] = useState<Chat[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [builder, setBuilder] = useState<BuilderState | null>(null);
  const [builderError, setBuilderError] = useState<string | null>(null);
  const [preview, setPreview] = useState<RulePreviewResponse | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [runs, setRuns] = useState<{ ruleId: string; runs: RuleRun[] } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const loaded = await api.rules();
      setRules(loaded);
      try {
        const catalog = await api.chats();
        setChats(catalog.chats);
      } catch {
        // Destination titles are a convenience; the builder still works.
      }
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const titles = new Map(chats.map((chat) => [chat.id, chat.title]));
  const fieldOptions = FIELDS.map((entry) => ({
    value: entry.value,
    label: t(entry.labelKey),
  }));
  const operatorOptions = OPERATORS.map((entry) => ({
    value: entry.value,
    label: t(entry.labelKey),
  }));
  const actionOptions = ACTIONS.map((entry) => ({
    value: entry.value,
    label: t(entry.labelKey),
  }));

  async function toggle(rule: RuleModel) {
    setBusyId(rule.id);
    try {
      const updated = await api.setRuleEnabled(rule.id, !rule.enabled);
      setRules((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusyId(null);
    }
  }

  async function move(rule: RuleModel, direction: -1 | 1) {
    const index = rules.findIndex((item) => item.id === rule.id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= rules.length) return;
    const next = [...rules];
    const [moved] = next.splice(index, 1);
    if (!moved) return;
    next.splice(target, 0, moved);
    setBusyId(rule.id);
    try {
      await api.reorderRules(next.map((item) => item.id));
      setRules(next.map((item, position) => ({ ...item, position })));
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusyId(null);
    }
  }

  function confirmDelete(rule: RuleModel) {
    dialog.show({
      title: t("rules.deleteTitle"),
      message: t("rules.deleteMessage", { name: rule.name }),
      actions: [
        { label: t("common.cancel"), cancel: true },
        {
          label: t("common.delete"),
          destructive: true,
          onPress: () => {
            setBusyId(rule.id);
            void api
              .deleteRule(rule.id)
              .then(() => {
                setRules((current) => current.filter((item) => item.id !== rule.id));
                if (builder?.id === rule.id) setBuilder(null);
              })
              .catch((cause: unknown) => setError(describeError(cause)))
              .finally(() => setBusyId(null));
          },
        },
      ],
    });
  }

  async function showRuns(rule: RuleModel) {
    setBusyId(rule.id);
    try {
      setRuns({ ruleId: rule.id, runs: await api.ruleRuns(rule.id, 25) });
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusyId(null);
    }
  }

  function updateCondition(index: number, patch: Partial<ConditionDraft>) {
    if (!builder) return;
    setPreview(null);
    setBuilderError(null);
    setBuilder({
      ...builder,
      conditions: builder.conditions.map((condition, position) =>
        position === index ? { ...condition, ...patch } : condition,
      ),
    });
  }

  function updateAction(index: number, patch: Partial<ActionDraft>) {
    if (!builder) return;
    setBuilderError(null);
    setBuilder({
      ...builder,
      actions: builder.actions.map((action, position) =>
        position === index ? { ...action, ...patch } : action,
      ),
    });
  }

  async function runPreview() {
    if (!builder) return;
    const problem = validate(builder, t);
    if (problem) {
      setBuilderError(problem);
      return;
    }
    setPreviewing(true);
    setBuilderError(null);
    try {
      setPreview(
        await api.previewRule({
          conditions: draftGroup(builder),
          actions: draftActions(builder),
          limit: 50,
        }),
      );
    } catch (cause) {
      setBuilderError(describeError(cause));
    } finally {
      setPreviewing(false);
    }
  }

  async function save() {
    if (!builder) return;
    const problem = validate(builder, t);
    if (problem) {
      setBuilderError(problem);
      return;
    }
    setSaving(true);
    setBuilderError(null);
    try {
      const body = {
        name: builder.name.trim(),
        enabled: builder.enabled,
        conditions: draftGroup(builder),
        actions: draftActions(builder),
      };
      const saved = builder.id
        ? await api.updateRule(builder.id, body)
        : await api.createRule(body);
      setRules((current) => {
        const exists = current.some((item) => item.id === saved.id);
        const next = exists
          ? current.map((item) => (item.id === saved.id ? saved : item))
          : [...current, saved];
        return next.sort((left, right) => left.position - right.position);
      });
      setBuilder(null);
      setPreview(null);
    } catch (cause) {
      setBuilderError(describeError(cause));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen>
      <View style={styles.header}>
        <IconButton icon="back" label={t("common.back")} onPress={() => router.back()} />
        <View style={styles.headerBody}>
          <AppText variant="title">{t("rules.title")}</AppText>
          <AppText variant="micro">
            {loading
              ? t("rules.reading")
              : t(rules.length === 1 ? "rules.countOne" : "rules.countOther", {
                  count: rules.length,
                })}
          </AppText>
        </View>
        <IconButton
          icon="retry"
          label={t("rules.refresh")}
          onPress={() => void load()}
        />
      </View>
      <Rule />
      <ScrollView
        contentContainerStyle={[
          styles.content,
          // Edge-to-edge Android does not resize for the IME, so pad the
          // content to keep the rule builder's name, condition, label and
          // webhook fields above the keys.
          Platform.OS === "android" && keyboardInset > 0
            ? { paddingBottom: 40 + keyboardInset }
            : null,
        ]}
      >
        {error ? <Notice tone="danger">{error}</Notice> : null}

        <AppText variant="meta">{t("rules.intro")}</AppText>

        {!builder ? (
          <Button
            variant="solid"
            onPress={() => {
              setBuilder(emptyBuilder());
              setBuilderError(null);
              setPreview(null);
            }}
          >
            {t("rules.new")}
          </Button>
        ) : null}

        {loading ? (
          <AppText variant="meta">{t("rules.loading")}</AppText>
        ) : rules.length === 0 && !builder ? (
          <AppText variant="readingTitle">{t("rules.empty")}</AppText>
        ) : null}

        {rules.map((rule, index) => (
          <Reveal
            key={rule.id}
            delay={Math.min(index, 5) * 30}
            distance={6}
            style={styles.ruleCard}
          >
            <View style={styles.ruleTitleRow}>
              <AppText variant="body" style={styles.ruleName}>
                {index + 1}. {rule.name}
              </AppText>
              <AppText
                variant="micro"
                color={rule.enabled ? colors.signal : colors.moss}
              >
                {rule.enabled ? t("rules.enabled") : t("rules.paused")}
              </AppText>
            </View>
            <AppText variant="micro">
              {t("rules.when", { summary: describeGroup(rule.conditions, t) })}
            </AppText>
            <AppText variant="micro">
              {t("rules.then", {
                summary: rule.actions.actions
                  .map((action) => describeAction(action, titles, t))
                  .join(", "),
              })}
            </AppText>
            <View style={styles.ruleActions}>
              <TextButton
                onPress={() => void move(rule, -1)}
                disabled={index === 0 || busyId === rule.id}
                color={index === 0 ? colors.moss : colors.ink}
              >
                {t("rules.up")}
              </TextButton>
              <TextButton
                onPress={() => void move(rule, 1)}
                disabled={index === rules.length - 1 || busyId === rule.id}
                color={index === rules.length - 1 ? colors.moss : colors.ink}
              >
                {t("rules.down")}
              </TextButton>
              <TextButton
                onPress={() => void toggle(rule)}
                disabled={busyId === rule.id}
              >
                {rule.enabled ? t("rules.pause") : t("rules.enable")}
              </TextButton>
              <TextButton
                onPress={() => {
                  setBuilder(builderFromRule(rule));
                  setBuilderError(null);
                  setPreview(null);
                  setRuns(null);
                }}
              >
                {t("rules.edit")}
              </TextButton>
              <TextButton
                onPress={() => void showRuns(rule)}
                disabled={busyId === rule.id}
              >
                {t("rules.activity")}
              </TextButton>
              <TextButton
                onPress={() => confirmDelete(rule)}
                disabled={busyId === rule.id}
                color={colors.danger}
              >
                {t("common.delete")}
              </TextButton>
            </View>
            {runs?.ruleId === rule.id ? (
              <Reveal style={styles.runs} distance={4}>
                <View style={styles.ruleTitleRow}>
                  <AppText variant="label">{t("rules.recentActivity")}</AppText>
                  <TextButton onPress={() => setRuns(null)} color={colors.moss}>
                    {t("common.close")}
                  </TextButton>
                </View>
                {runs.runs.length === 0 ? (
                  <AppText variant="micro">{t("rules.noMatches")}</AppText>
                ) : (
                  runs.runs.map((run) => (
                    <AppText key={run.id} variant="micro">
                      {new Date(run.at).toLocaleString()} ·{" "}
                      {run.actions.join(", ") || t("rules.noActions")}
                      {run.error ? ` · ${run.error}` : ""}
                    </AppText>
                  ))
                )}
              </Reveal>
            ) : null}
          </Reveal>
        ))}

        {builder ? (
          <Reveal style={styles.editor}>
            <View style={styles.ruleTitleRow}>
              <AppText variant="section">
                {builder.id ? t("rules.editRule") : t("rules.new")}
              </AppText>
              <TextButton
                onPress={() => {
                  setBuilder(null);
                  setPreview(null);
                  setBuilderError(null);
                }}
                color={colors.moss}
              >
                {t("common.cancel")}
              </TextButton>
            </View>

            <Field
              label={t("rules.name")}
              value={builder.name}
              onChangeText={(name) => {
                setBuilder({ ...builder, name });
                setBuilderError(null);
              }}
              placeholder={t("rules.namePlaceholder")}
              maxLength={120}
            />

            <View style={styles.row}>
              <AppText variant="label">{t("rules.enabledLabel")}</AppText>
              <Segmented
                label={t("rules.enabledA11y")}
                options={[
                  { value: "on", label: t("rules.on") },
                  { value: "off", label: t("rules.off") },
                ]}
                value={builder.enabled ? "on" : "off"}
                onChange={(value) =>
                  setBuilder({ ...builder, enabled: value === "on" })
                }
              />
            </View>

            <View style={styles.row}>
              <AppText variant="label">{t("rules.match")}</AppText>
              <Segmented
                label={t("rules.combinationA11y")}
                options={[
                  { value: "all", label: t("rules.all") },
                  { value: "any", label: t("rules.any") },
                ]}
                value={builder.mode}
                onChange={(mode) => {
                  setBuilder({ ...builder, mode });
                  setPreview(null);
                }}
              />
            </View>

            <AppText variant="label">{t("rules.conditions")}</AppText>
            {builder.conditions.map((condition, index) => (
              <View key={index} style={styles.subCard}>
                <AppText variant="label">{t("rules.fieldLabel")}</AppText>
                <ChipRow
                  label={t("rules.fieldA11y")}
                  options={fieldOptions}
                  value={condition.field}
                  onChange={(field) =>
                    updateCondition(index, {
                      field,
                      op: field === "time_window" ? "eq" : condition.op,
                      value: isBooleanField(field) ? "false" : condition.value,
                    })
                  }
                />
                <AppText variant="label">{t("rules.operator")}</AppText>
                <ChipRow
                  label={t("rules.operatorA11y")}
                  options={operatorOptions}
                  value={condition.op}
                  onChange={(op) => updateCondition(index, { op })}
                />
                {isBooleanField(condition.field) ? (
                  <Segmented
                    label={t("rules.valueA11y")}
                    options={[
                      { value: "true", label: t("rules.true") },
                      { value: "false", label: t("rules.false") },
                    ]}
                    value={booleanValue(condition) ? "true" : "false"}
                    onChange={(value) => updateCondition(index, { value })}
                  />
                ) : (
                  <Field
                    label={t("rules.value")}
                    value={condition.value}
                    onChangeText={(value) => updateCondition(index, { value })}
                    placeholder={
                      condition.op === "in"
                        ? t("rules.valuePlaceholderComma")
                        : condition.field === "time_window"
                          ? t("rules.valuePlaceholderTime")
                          : t("rules.valuePlaceholder")
                    }
                    autoCapitalize="none"
                  />
                )}
                <TextButton
                  onPress={() =>
                    setBuilder({
                      ...builder,
                      conditions: builder.conditions.filter(
                        (_, position) => position !== index,
                      ),
                    })
                  }
                  disabled={builder.conditions.length === 1}
                  color={colors.moss}
                >
                  {t("rules.removeCondition")}
                </TextButton>
              </View>
            ))}
            <TextButton
              onPress={() =>
                setBuilder({
                  ...builder,
                  conditions: [...builder.conditions, emptyCondition()],
                })
              }
            >
              {t("rules.addCondition")}
            </TextButton>

            <AppText variant="label">{t("rules.actions")}</AppText>
            {builder.actions.map((action, index) => (
              <View key={index} style={styles.subCard}>
                <ChipRow
                  label={t("rules.actionTypeA11y")}
                  options={actionOptions}
                  value={action.type}
                  onChange={(type) => updateAction(index, { type })}
                />
                {action.type === "add_label" ||
                action.type === "remove_label" ||
                action.type === "supersede" ? (
                  <Field
                    label={t("rules.label")}
                    value={action.label}
                    onChangeText={(label) => updateAction(index, { label })}
                    placeholder={t("rules.labelPlaceholder")}
                    maxLength={40}
                  />
                ) : null}
                {action.type === "forward" ? (
                  <View style={styles.fieldGroup}>
                    <AppText variant="label">{t("rules.destinationChat")}</AppText>
                    <View style={styles.chatChips}>
                      {chats.map((chat) => {
                        const active = action.chat_id === chat.id;
                        return (
                          <Pressable
                            key={chat.id}
                            accessibilityRole="radio"
                            accessibilityState={{ checked: active }}
                            onPress={() =>
                              updateAction(index, { chat_id: chat.id })
                            }
                            style={[
                              styles.chip,
                              active ? styles.chipActive : null,
                            ]}
                          >
                            <AppText
                              variant="micro"
                              color={active ? colors.paper : colors.ink}
                            >
                              {chat.title}
                            </AppText>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                ) : null}
                {action.type === "webhook" ? (
                  <>
                    <Field
                      label={t("rules.webhookUrl")}
                      value={action.url}
                      onChangeText={(url) => updateAction(index, { url })}
                      placeholder={t("rules.webhookUrlPlaceholder")}
                      autoCapitalize="none"
                      keyboardType="url"
                    />
                    <Field
                      label={t("rules.secret")}
                      value={action.secret}
                      onChangeText={(secret) => updateAction(index, { secret })}
                      placeholder={t("rules.secretPlaceholder")}
                      autoCapitalize="none"
                      secureTextEntry
                    />
                  </>
                ) : null}
                <TextButton
                  onPress={() =>
                    setBuilder({
                      ...builder,
                      actions: builder.actions.filter(
                        (_, position) => position !== index,
                      ),
                    })
                  }
                  disabled={builder.actions.length === 1}
                  color={colors.moss}
                >
                  {t("rules.removeAction")}
                </TextButton>
              </View>
            ))}
            <TextButton
              onPress={() =>
                setBuilder({
                  ...builder,
                  actions: [...builder.actions, emptyAction()],
                })
              }
            >
              {t("rules.addAction")}
            </TextButton>

            {builderError ? (
              <AppText variant="micro" color={colors.danger}>
                {builderError}
              </AppText>
            ) : null}

            <View style={styles.row}>
              <Button variant="solid" onPress={() => void save()} loading={saving}>
                {builder.id ? t("rules.saveChanges") : t("rules.create")}
              </Button>
              <Button
                variant="outline"
                onPress={() => void runPreview()}
                loading={previewing}
              >
                {t("rules.preview")}
              </Button>
            </View>

            {preview ? (
              <Reveal style={styles.preview} distance={4}>
                <AppText variant="label">
                  {t("rules.previewCount", {
                    matched: preview.matched,
                    sampled: preview.sampled,
                  })}
                </AppText>
                {preview.samples.length === 0 ? (
                  <AppText variant="micro">{t("rules.previewEmpty")}</AppText>
                ) : (
                  preview.samples.slice(0, 8).map((sample) => (
                    <AppText key={sample.message_id} variant="micro">
                      {sample.chat_title} ·{" "}
                      {sample.preview || t("common.attachment")} ·{" "}
                      {new Date(sample.timestamp).toLocaleString()}
                    </AppText>
                  ))
                )}
              </Reveal>
            ) : null}
          </Reveal>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const styles = createStyles(() => ({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 4,
    minHeight: 54,
  },
  headerBody: { flex: 1, gap: 2 },
  content: {
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 40,
    gap: 14,
  },
  row: { gap: 8 },
  ruleCard: {
    borderBottomWidth: 1,
    borderBottomColor: colors.rule,
    paddingBottom: 12,
    gap: 5,
  },
  ruleTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  ruleName: { flex: 1, fontFamily: fonts.uiSemibold },
  ruleActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 14,
    marginTop: 2,
  },
  runs: { gap: 4, paddingTop: 4 },
  editor: { gap: 12, paddingTop: 8 },
  subCard: {
    gap: 6,
    borderWidth: 1,
    borderColor: colors.rule,
    padding: 10,
  },
  fieldGroup: { gap: 6 },
  chips: { flexDirection: "row", gap: 6, paddingVertical: 2 },
  chatChips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    minHeight: 32,
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.edge,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  chipActive: { backgroundColor: colors.ink, borderColor: colors.ink },
  preview: {
    gap: 4,
    borderLeftWidth: 2,
    borderLeftColor: colors.signal,
    paddingLeft: 10,
  },
}));
