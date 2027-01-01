"use client";

import {
  Children,
  Fragment,
  cloneElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";

import { useI18n } from "@/lib/i18n";

export const inputClass =
  "block min-h-12 w-full rounded-xl border border-edge border-control-edge! bg-paper-raised px-3.5 py-2.5 text-base text-ink transition-colors placeholder:text-moss aria-invalid:border-danger focus-visible:border-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal/35";

/** Native mobile Field look: label, single underline, no boxed fill. */
export const underlineInputClass =
  "block min-h-12 w-full rounded-none border-b border-edge bg-transparent px-0 py-2.5 text-message leading-[22px] text-ink transition-colors placeholder:text-moss aria-invalid:border-danger focus-visible:border-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal/35 focus-visible:ring-offset-0 disabled:cursor-not-allowed disabled:opacity-45";

interface FieldProps {
  label: string;
  htmlFor: string;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
  optional?: boolean;
  /** `underline` matches native auth fields; `filled` keeps boxed forms. */
  appearance?: "underline" | "filled";
}

const CONTROL_TAGS = new Set(["input", "textarea", "select"]);

function wireControl(
  node: ReactNode,
  describedBy: string | undefined,
  invalid: boolean,
): ReactNode {
  if (
    node === null ||
    node === undefined ||
    typeof node === "boolean" ||
    typeof node === "string" ||
    typeof node === "number"
  ) {
    return node;
  }
  if (Array.isArray(node)) {
    return node.map((child) => wireControl(child, describedBy, invalid));
  }
  if (!isValidElement(node)) return node;

  const props = node.props as {
    children?: ReactNode;
    "aria-describedby"?: string;
  };

  if (typeof node.type === "string" && CONTROL_TAGS.has(node.type)) {
    const existing =
      typeof props["aria-describedby"] === "string"
        ? props["aria-describedby"].split(/\s+/).filter(Boolean)
        : [];
    const merged = describedBy
      ? Array.from(new Set([...existing, describedBy])).join(" ")
      : props["aria-describedby"];
    const nextProps: Record<string, unknown> = {};
    if (merged) nextProps["aria-describedby"] = merged;
    if (invalid) nextProps["aria-invalid"] = true;
    return cloneElement(node as ReactElement<Record<string, unknown>>, nextProps);
  }

  if (node.type === Fragment || typeof node.type === "string") {
    if (props.children === undefined) return node;
    const nextChildren = Children.map(props.children, (child) =>
      wireControl(child, describedBy, invalid),
    );
    return cloneElement(
      node as ReactElement<{ children?: ReactNode }>,
      {},
      nextChildren,
    );
  }

  return node;
}

export function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
  optional,
  appearance = "filled",
}: FieldProps) {
  const { t } = useI18n();
  const describedBy = error
    ? `${htmlFor}-error`
    : hint
      ? `${htmlFor}-hint`
      : undefined;
  const wiredChildren = Children.map(children, (child) =>
    wireControl(child, describedBy, Boolean(error)),
  );

  return (
    <div className="space-y-1.5" data-field-appearance={appearance}>
      <div className="flex items-baseline justify-between gap-3">
        <label
          htmlFor={htmlFor}
          className="text-meta leading-[18px] font-medium text-moss"
        >
          {label}
        </label>
        {optional ? (
          <span className="text-micro leading-[15px] text-moss">
            {t("accounts.optional")}
          </span>
        ) : null}
      </div>
      {wiredChildren}
      {hint && !error ? (
        <p
          id={`${htmlFor}-hint`}
          className="text-micro leading-[15px] text-moss"
        >
          {hint}
        </p>
      ) : null}
      {error ? (
        <p
          id={`${htmlFor}-error`}
          role="alert"
          className="text-micro leading-[15px] text-danger"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
