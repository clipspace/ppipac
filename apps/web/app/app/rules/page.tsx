"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type {
  Chat,
  Rule,
  RuleAction,
  RuleActionSet,
  RuleCondition,
  RuleConditionGroup,
  RuleField,
  RuleOperator,
  RulePreviewResponse,
  RuleRun,
} from "@ppipac/contracts";

import { RequireAuth } from "@/components/auth/require-auth";
import { ControlRoom } from "@/components/control-room";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { AlertIcon, RulesIcon } from "@/components/ui/icons";
import { useToast } from "@/components/ui/toast";
import { api, isApiError } from "@/lib/api";

const FIELDS: { value: RuleField; label: string }[] = [
  { value: "source", label: "Source" },
  { value: "account_id", label: "Account" },
  { value: "chat_id", label: "Chat" },
  { value: "sender", label: "Sender" },
  { value: "text", label: "Text" },
  { value: "kind", label: "Kind" },
  { value: "has_media", label: "Has media" },
  { value: "is_group", label: "Group chat" },
  { value: "time_window", label: "Time window (UTC)" },
];

const OPERATORS: { value: RuleOperator; label: string }[] = [
  { value: "eq", label: "equals" },
  { value: "neq", label: "does not equal" },
  { value: "contains", label: "contains" },
  { value: "prefix", label: "starts with" },
  { value: "in", label: "is one of" },
  { value: "gt", label: "after" },
  { value: "lt", label: "before" },
];

const BOOLEAN_FIELDS: RuleField[] = ["has_media", "is_group"];
const NUMBER_FREE_OPERATORS: RuleOperator[] = ["contains", "prefix", "gt", "lt"];

type ActionType = RuleAction["type"];

const ACTIONS: { value: ActionType; label: string }[] = [
  { value: "add_label", label: "Add label" },
  { value: "remove_label", label: "Remove label" },
  { value: "archive", label: "Archive chat" },
  { value: "mute", label: "Mute chat" },
  { value: "pin", label: "Pin chat" },
  { value: "star", label: "Star message" },
  { value: "mark_read", label: "Mark chat read" },
  { value: "forward", label: "Forward to chat" },
  { value: "webhook", label: "Call signed webhook" },
  { value: "supersede", label: "Mute and label (supersede)" },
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

function emptyBuilder(): BuilderState {
  return {
    id: null,
    name: "",
    enabled: true,
    mode: "all",
    conditions: [{ field: "text", op: "contains", value: "" }],
    actions: [{ type: "add_label", label: "", chat_id: "", url: "", secret: "" }],
  };
}

function fieldHasValue(field: RuleField): boolean {
  return BOOLEAN_FIELDS.includes(field);
}

function defaultOp(field: RuleField): RuleOperator {
  if (field === "time_window") return "eq";
  if (BOOLEAN_FIELDS.includes(field)) return "eq";
  return "contains";
}

function defaultActionDraft(): ActionDraft {
  return { type: "add_label", label: "", chat_id: "", url: "", secret: "" };
}

function draftValue(condition: ConditionDraft): RuleCondition["value"] {
  if (fieldHasValue(condition.field)) return condition.value === "true";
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
    value: draftValue(condition),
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

function validateBuilder(builder: BuilderState): string | null {
  if (!builder.name.trim()) return "Give the rule a name.";
  if (builder.name.trim().length > 120) return "Rule names are limited to 120 characters.";
  if (builder.conditions.length === 0) return "Add at least one condition.";
  for (const condition of builder.conditions) {
    const usesValue = !fieldHasValue(condition.field);
    if (usesValue && !condition.value.trim()) {
      return "Every condition needs a value.";
    }
    if (fieldHasValue(condition.field) && !["true", "false"].includes(condition.value)) {
      return "Boolean conditions accept true or false.";
    }
    if (NUMBER_FREE_OPERATORS.includes(condition.op) && fieldHasValue(condition.field)) {
      return "That operator does not apply to a boolean field.";
    }
  }
  if (builder.actions.length === 0) return "Add at least one action.";
  for (const action of builder.actions) {
    if (
      (action.type === "add_label" ||
        action.type === "remove_label" ||
        action.type === "supersede") &&
      !action.label.trim()
    ) {
      return "Label actions need a label.";
    }
    if (action.type === "forward" && !action.chat_id) {
      return "Choose a destination chat for the forward action.";
    }
    if (action.type === "webhook") {
      if (!/^https?:\/\//i.test(action.url.trim())) {
        return "Webhook URLs must start with http:// or https://.";
      }
      if (action.secret.length < 16) {
        return "Webhook secrets must be at least 16 characters.";
      }
    }
  }
  return null;
}

function describeCondition(condition: RuleCondition): string {
  const operator =
    OPERATORS.find((entry) => entry.value === condition.op)?.label ?? condition.op;
  const value = Array.isArray(condition.value)
    ? condition.value.join(", ")
    : String(condition.value);
  return `${condition.field} ${operator} ${value}`;
}

function describeGroup(group: RuleConditionGroup): string {
  const rows = group.all ?? group.any ?? [];
  const joiner = group.all ? " and " : " or ";
  const text = rows.map(describeCondition).join(joiner);
  return group.not ? `not (${text})` : text;
}

function describeAction(action: RuleAction): string {
  switch (action.type) {
    case "add_label":
      return `label +${action.label}`;
    case "remove_label":
      return `label −${action.label}`;
    case "forward":
      return "forward";
    case "webhook":
      return "webhook";
    case "supersede":
      return `supersede +${action.label}`;
    default:
      return action.type.replaceAll("_", " ");
  }
}

function describeError(error: unknown): string {
  if (isApiError(error)) return error.displayMessage;
  if (error instanceof Error) return error.message;
  return "Something went wrong.";
}

function builderFromRule(rule: Rule): BuilderState {
  const group = rule.conditions;
  const conditions: ConditionDraft[] = (group.all ?? group.any ?? []).map((condition) => ({
    field: condition.field,
    op: condition.op,
    value: Array.isArray(condition.value)
      ? condition.value.map(String).join(", ")
      : String(condition.value),
  }));
  const actions: ActionDraft[] = rule.actions.actions.map((action) => {
    const draft = defaultActionDraft();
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
    conditions: conditions.length > 0 ? conditions : [{ field: "text", op: "contains", value: "" }],
    actions: actions.length > 0 ? actions : [defaultActionDraft()],
  };
}

export default function RulesPage() {
  return (
    <RequireAuth>
      <ControlRoom>
        <RulesBody />
      </ControlRoom>
    </RequireAuth>
  );
}

function RulesBody() {
  const [rules, setRules] = useState<Rule[]>([]);
  const [chats, setChats] = useState<Chat[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [builder, setBuilder] = useState<BuilderState | null>(null);
  const [builderError, setBuilderError] = useState<string | null>(null);
  const [preview, setPreview] = useState<RulePreviewResponse | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [runs, setRuns] = useState<{ ruleId: string; runs: RuleRun[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const { pushToast } = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [loadedRules, catalog] = await Promise.all([
        api.listRules(),
        api.listChats(),
      ]);
      setRules(loadedRules);
      setChats(catalog.chats);
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const chatTitle = useMemo(
    () => new Map(chats.map((chat) => [chat.id, chat.title])),
    [chats],
  );

  async function toggle(rule: Rule) {
    setBusyId(rule.id);
    try {
      const updated = await api.setRuleEnabled(rule.id, !rule.enabled);
      setRules((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      pushToast({
        message: updated.enabled ? "Rule enabled." : "Rule paused.",
        tone: "success",
      });
    } catch (cause) {
      pushToast({ message: describeError(cause), tone: "error" });
    } finally {
      setBusyId(null);
    }
  }

  async function move(rule: Rule, direction: -1 | 1) {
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
      pushToast({ message: describeError(cause), tone: "error" });
    } finally {
      setBusyId(null);
    }
  }

  async function remove(rule: Rule) {
    if (!window.confirm(`Delete “${rule.name}” and its run history?`)) return;
    setBusyId(rule.id);
    try {
      await api.deleteRule(rule.id);
      setRules((current) => current.filter((item) => item.id !== rule.id));
      if (builder?.id === rule.id) setBuilder(null);
      pushToast({ message: "Rule deleted.", tone: "success" });
    } catch (cause) {
      pushToast({ message: describeError(cause), tone: "error" });
    } finally {
      setBusyId(null);
    }
  }

  async function showRuns(rule: Rule) {
    setBusyId(rule.id);
    try {
      const loaded = await api.listRuleRuns(rule.id, 25);
      setRuns({ ruleId: rule.id, runs: loaded });
    } catch (cause) {
      pushToast({ message: describeError(cause), tone: "error" });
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
    const problem = validateBuilder(builder);
    if (problem) {
      setBuilderError(problem);
      return;
    }
    setPreviewing(true);
    setBuilderError(null);
    try {
      const result = await api.previewRule({
        conditions: draftGroup(builder),
        actions: draftActions(builder),
        limit: 50,
      });
      setPreview(result);
    } catch (cause) {
      setBuilderError(describeError(cause));
    } finally {
      setPreviewing(false);
    }
  }

  async function save() {
    if (!builder) return;
    const problem = validateBuilder(builder);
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
      pushToast({
        message: builder.id ? "Rule updated." : "Rule created.",
        tone: "success",
      });
    } catch (cause) {
      setBuilderError(describeError(cause));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="m3-page mx-auto w-full max-w-3xl px-5 py-8 sm:px-8 sm:py-10">
        <header className="border-b border-outline-variant pb-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h1 className="flex items-center gap-2 text-headline-medium text-on-surface">
              <RulesIcon className="h-6 w-6 text-on-surface-variant" />
              Rules
            </h1>
            <Link
              href="/app"
              className="m3-state inline-flex min-h-8 items-center rounded-full px-2 text-label-large text-primary underline underline-offset-4"
            >
              Back to conversations
            </Link>
          </div>
          <p className="mt-1 max-w-2xl text-body-medium text-on-surface-variant">
            Rules run on the server when a message arrives, including history
            imports and messages you send. They never leave this instance except
            through an explicit signed webhook.
          </p>
        </header>

        {error ? (
          <div className="py-10">
            <p className="text-title-small text-on-surface">Rules could not load.</p>
            <p className="mt-1 text-body-small text-on-surface-variant">{error}</p>
            <Button variant="secondary" size="sm" className="mt-3" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        ) : loading ? (
          <div className="space-y-4 py-8" aria-busy="true">
            <div className="skeleton h-4 w-40" />
            <div className="skeleton h-20 w-full" />
            <div className="skeleton h-20 w-full" />
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 py-5">
              <p className="text-body-small text-on-surface-variant" aria-live="polite">
                {rules.length === 0
                  ? "No rules yet."
                  : `${rules.length} ${rules.length === 1 ? "rule" : "rules"} · evaluated top to bottom`}
              </p>
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setBuilder(emptyBuilder());
                  setBuilderError(null);
                  setPreview(null);
                }}
              >
                New rule
              </Button>
            </div>

            {rules.length === 0 ? (
              <div className="rounded-md border border-outline-variant bg-surface-container-low px-6 py-8 text-center shadow-[var(--md-sys-elevation-level1)]">
                <p className="text-title-large text-on-surface">Nothing automated yet.</p>
                <p className="mx-auto mt-2 max-w-md text-body-medium text-on-surface-variant">
                  Start with a label: every message from a source that contains a
                  word gets tagged, and the chat shows it in the list.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-outline-variant">
                {rules.map((rule, index) => (
                  <li key={rule.id} className="py-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-label-small text-on-surface-variant">#{index + 1}</span>
                      <span className="text-title-small text-on-surface">{rule.name}</span>
                      <span
                        className={`rounded-sm border px-2 py-1 text-label-medium ${
                          rule.enabled
                            ? "border-transparent bg-secondary-container text-on-secondary-container"
                            : "border-outline text-on-surface-variant"
                        }`}
                      >
                        {rule.enabled ? "Enabled" : "Paused"}
                      </span>
                      <div className="ml-auto flex items-center gap-1">
                        <Button
                          variant="quiet"
                          size="sm"
                          onClick={() => void move(rule, -1)}
                          disabled={index === 0 || busyId === rule.id}
                          aria-label={`Move ${rule.name} up`}
                        >
                          ↑
                        </Button>
                        <Button
                          variant="quiet"
                          size="sm"
                          onClick={() => void move(rule, 1)}
                          disabled={index === rules.length - 1 || busyId === rule.id}
                          aria-label={`Move ${rule.name} down`}
                        >
                          ↓
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void toggle(rule)}
                          disabled={busyId === rule.id}
                        >
                          {rule.enabled ? "Pause" : "Enable"}
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setBuilder(builderFromRule(rule));
                            setBuilderError(null);
                            setPreview(null);
                            setRuns(null);
                          }}
                        >
                          Edit
                        </Button>
                        <Button
                          variant="quiet"
                          size="sm"
                          onClick={() => void showRuns(rule)}
                          disabled={busyId === rule.id}
                        >
                          Activity
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => void remove(rule)}
                          disabled={busyId === rule.id}
                        >
                          Delete
                        </Button>
                      </div>
                    </div>
                    <p className="mt-2 text-body-small text-on-surface-variant">
                      When {describeGroup(rule.conditions)}
                    </p>
                    <p className="mt-0.5 text-body-small text-on-surface-variant">
                      Then{" "}
                      {rule.actions.actions
                        .map((action) =>
                          action.type === "forward"
                            ? `forward → ${chatTitle.get(action.chat_id) ?? action.chat_id}`
                            : describeAction(action),
                        )
                        .join(", ")}
                    </p>
                    {runs?.ruleId === rule.id ? (
                      <div className="mt-3 rounded-md border border-outline-variant bg-surface-container-low px-4 py-3">
                        <div className="flex items-center justify-between">
                          <p className="text-title-small text-on-surface">
                            Recent activity
                          </p>
                          <Button
                            variant="quiet"
                            size="sm"
                            onClick={() => setRuns(null)}
                          >
                            Close
                          </Button>
                        </div>
                        {runs.runs.length === 0 ? (
                          <p className="mt-1 text-label-small text-on-surface-variant">
                            No matched messages yet. Runs record only matches.
                          </p>
                        ) : (
                          <ul className="mt-1 divide-y divide-outline-variant">
                            {runs.runs.map((run) => (
                              <li key={run.id} className="py-1.5 text-label-small text-on-surface-variant">
                                <span className="text-on-surface">
                                  {new Date(run.at).toLocaleString()}
                                </span>
                                {" · "}
                                {run.actions.join(", ") || "no actions"}
                                {run.error ? (
                                  <span className="ml-2 inline-flex items-center gap-1 text-error">
                                    <AlertIcon className="h-3 w-3" />
                                    {run.error}
                                  </span>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}

            {builder ? (
              <section className="mt-8 rounded-md border border-outline-variant bg-surface-container-low px-6 py-6 shadow-[var(--md-sys-elevation-level1)]">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-title-large text-on-surface">
                    {builder.id ? "Edit rule" : "New rule"}
                  </h2>
                  <Button
                    variant="quiet"
                    size="sm"
                    onClick={() => {
                      setBuilder(null);
                      setPreview(null);
                      setBuilderError(null);
                    }}
                  >
                    Cancel
                  </Button>
                </div>

                <div className="mt-4 space-y-4">
                  <Field label="Name" htmlFor="rule-name">
                    <input
                      id="rule-name"
                      className={inputClass}
                      value={builder.name}
                      maxLength={120}
                      onChange={(event) => {
                        setBuilder({ ...builder, name: event.target.value });
                        setBuilderError(null);
                      }}
                      placeholder="Invoice triage"
                    />
                  </Field>

                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-2 text-body-small text-on-surface-variant">
                      <input
                        type="checkbox"
                        checked={builder.enabled}
                        onChange={(event) =>
                          setBuilder({ ...builder, enabled: event.target.checked })
                        }
                      />
                      Enabled
                    </label>
                    <label className="flex items-center gap-2 text-body-small text-on-surface-variant">
                      Match
                      <select
                        className="min-h-10 rounded-xs border border-outline bg-surface px-2.5 py-1.5 text-body-medium text-on-surface"
                        value={builder.mode}
                        onChange={(event) => {
                          setBuilder({
                            ...builder,
                            mode: event.target.value === "any" ? "any" : "all",
                          });
                          setPreview(null);
                        }}
                      >
                        <option value="all">all conditions</option>
                        <option value="any">any condition</option>
                      </select>
                    </label>
                  </div>

                  <div>
                    <p className="text-title-small text-primary">Conditions</p>
                    <ul className="mt-2 space-y-2">
                      {builder.conditions.map((condition, index) => (
                        <li
                          key={index}
                          className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)_auto]"
                        >
                          <select
                            aria-label="Condition field"
                            className="min-h-10 rounded-xs border border-outline bg-surface px-2.5 py-1.5 text-body-medium text-on-surface"
                            value={condition.field}
                            onChange={(event) => {
                              const field = event.target.value as RuleField;
                              updateCondition(index, {
                                field,
                                op: defaultOp(field),
                                value: fieldHasValue(field) ? "false" : condition.value,
                              });
                            }}
                          >
                            {FIELDS.map((field) => (
                              <option key={field.value} value={field.value}>
                                {field.label}
                              </option>
                            ))}
                          </select>
                          <select
                            aria-label="Condition operator"
                            className="min-h-10 rounded-xs border border-outline bg-surface px-2.5 py-1.5 text-body-medium text-on-surface"
                            value={condition.op}
                            onChange={(event) =>
                              updateCondition(index, {
                                op: event.target.value as RuleOperator,
                              })
                            }
                          >
                            {OPERATORS.map((operator) => (
                              <option key={operator.value} value={operator.value}>
                                {operator.label}
                              </option>
                            ))}
                          </select>
                          {fieldHasValue(condition.field) ? (
                            <select
                              aria-label="Condition value"
                              className="min-h-10 rounded-xs border border-outline bg-surface px-2.5 py-1.5 text-body-medium text-on-surface"
                              value={condition.value}
                              onChange={(event) =>
                                updateCondition(index, { value: event.target.value })
                              }
                            >
                              <option value="true">true</option>
                              <option value="false">false</option>
                            </select>
                          ) : (
                            <input
                              aria-label="Condition value"
                              className="min-h-10 rounded-xs border border-outline bg-surface px-2.5 py-1.5 text-body-medium text-on-surface"
                              value={condition.value}
                              onChange={(event) =>
                                updateCondition(index, { value: event.target.value })
                              }
                              placeholder={
                                condition.op === "in"
                                  ? "comma, separated, values"
                                  : condition.field === "time_window"
                                    ? "09:00-17:00"
                                    : "value"
                              }
                            />
                          )}
                          <Button
                            variant="quiet"
                            size="sm"
                            aria-label="Remove condition"
                            disabled={builder.conditions.length === 1}
                            onClick={() => {
                              setPreview(null);
                              setBuilder({
                                ...builder,
                                conditions: builder.conditions.filter(
                                  (_, position) => position !== index,
                                ),
                              });
                            }}
                          >
                            ×
                          </Button>
                        </li>
                      ))}
                    </ul>
                    <Button
                      variant="quiet"
                      size="sm"
                      className="mt-2"
                      onClick={() =>
                        setBuilder({
                          ...builder,
                          conditions: [
                            ...builder.conditions,
                            { field: "text", op: "contains", value: "" },
                          ],
                        })
                      }
                    >
                      Add condition
                    </Button>
                  </div>

                  <div>
                    <p className="text-title-small text-primary">Actions</p>
                    <ul className="mt-2 space-y-2">
                      {builder.actions.map((action, index) => (
                        <li key={index} className="space-y-2 border-b border-outline-variant pb-2">
                          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                            <select
                              aria-label="Action type"
                              className="min-h-10 rounded-xs border border-outline bg-surface px-2.5 py-1.5 text-body-medium text-on-surface"
                              value={action.type}
                              onChange={(event) =>
                                updateAction(index, {
                                  type: event.target.value as ActionType,
                                })
                              }
                            >
                              {ACTIONS.map((entry) => (
                                <option key={entry.value} value={entry.value}>
                                  {entry.label}
                                </option>
                              ))}
                            </select>
                            {action.type === "add_label" ||
                            action.type === "remove_label" ||
                            action.type === "supersede" ? (
                              <input
                                aria-label="Action label"
                                className="min-h-10 rounded-xs border border-outline bg-surface px-2.5 py-1.5 text-body-medium text-on-surface"
                                value={action.label}
                                maxLength={40}
                                onChange={(event) =>
                                  updateAction(index, { label: event.target.value })
                                }
                                placeholder="Finance"
                              />
                            ) : action.type === "forward" ? (
                              <select
                                aria-label="Forward destination"
                                className="min-h-10 rounded-xs border border-outline bg-surface px-2.5 py-1.5 text-body-medium text-on-surface"
                                value={action.chat_id}
                                onChange={(event) =>
                                  updateAction(index, { chat_id: event.target.value })
                                }
                              >
                                <option value="">Choose a chat…</option>
                                {chats.map((chat) => (
                                  <option key={chat.id} value={chat.id}>
                                    {chat.title}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span className="self-center text-label-small text-on-surface-variant">
                                Runs without extra options.
                              </span>
                            )}
                            <Button
                              variant="quiet"
                              size="sm"
                              aria-label="Remove action"
                              disabled={builder.actions.length === 1}
                              onClick={() =>
                                setBuilder({
                                  ...builder,
                                  actions: builder.actions.filter(
                                    (_, position) => position !== index,
                                  ),
                                })
                              }
                            >
                              ×
                            </Button>
                          </div>
                          {action.type === "webhook" ? (
                            <div className="grid gap-2 sm:grid-cols-2">
                              <input
                                aria-label="Webhook URL"
                                className="min-h-10 rounded-xs border border-outline bg-surface px-2.5 py-1.5 text-body-medium text-on-surface"
                                value={action.url}
                                onChange={(event) =>
                                  updateAction(index, { url: event.target.value })
                                }
                                placeholder="https://example.test/ppipac"
                              />
                              <input
                                aria-label="Webhook secret"
                                type="password"
                                className="min-h-10 rounded-xs border border-outline bg-surface px-2.5 py-1.5 text-body-medium text-on-surface"
                                value={action.secret}
                                onChange={(event) =>
                                  updateAction(index, { secret: event.target.value })
                                }
                                placeholder="Shared secret (16+ characters)"
                              />
                            </div>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                    <Button
                      variant="quiet"
                      size="sm"
                      className="mt-2"
                      onClick={() =>
                        setBuilder({
                          ...builder,
                          actions: [...builder.actions, defaultActionDraft()],
                        })
                      }
                    >
                      Add action
                    </Button>
                  </div>

                  {builderError ? (
                    <p role="alert" className="text-body-small text-error">
                      {builderError}
                    </p>
                  ) : null}

                  <div className="flex flex-wrap gap-2">
                    <Button variant="primary" onClick={() => void save()} disabled={saving}>
                      {saving ? "Saving…" : builder.id ? "Save changes" : "Create rule"}
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => void runPreview()}
                      disabled={previewing}
                    >
                      {previewing ? "Checking…" : "Preview matches"}
                    </Button>
                  </div>

                  {preview ? (
                    <div className="rounded-md border border-outline-variant bg-surface-container-low px-4 py-3">
                      <p className="text-title-small text-on-surface">
                        {preview.matched} of {preview.sampled} recent messages match
                      </p>
                      {preview.samples.length === 0 ? (
                        <p className="mt-1 text-label-small text-on-surface-variant">
                          Nothing matched. Preview uses only the newest messages on
                          this server.
                        </p>
                      ) : (
                        <ul className="mt-1 divide-y divide-outline-variant">
                          {preview.samples.map((sample) => (
                            <li key={sample.message_id} className="py-1.5 text-label-small text-on-surface-variant">
                              <span className="text-on-surface">{sample.chat_title}</span>
                              {" · "}
                              {sample.preview || "Attachment"}
                              {" · "}
                              {new Date(sample.timestamp).toLocaleString()}
                              {sample.actions.length > 0 ? (
                                <span> · would {sample.actions.join(", ")}</span>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ) : null}
                </div>
              </section>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
