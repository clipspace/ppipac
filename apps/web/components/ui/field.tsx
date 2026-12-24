import type { ReactNode } from "react";

export const inputClass =
  "block w-full min-h-14 rounded-xs border border-outline bg-surface px-4 py-3.5 text-body-large text-on-surface placeholder:text-on-surface-variant transition-colors focus-visible:border-primary focus-visible:shadow-[inset_0_0_0_1px_var(--md-sys-color-primary)] focus-visible:outline-none disabled:cursor-not-allowed disabled:border-on-surface/12 disabled:bg-on-surface/12 disabled:text-on-surface/38";

interface FieldProps {
  label: string;
  htmlFor: string;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
  optional?: boolean;
}

export function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
  optional,
}: FieldProps) {
  return (
    <div className="group space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label
          htmlFor={htmlFor}
          className={`text-title-small transition-colors group-focus-within:text-primary ${
            error ? "text-error" : "text-on-surface"
          }`}
        >
          {label}
        </label>
        {optional ? (
          <span className="text-label-small text-on-surface-variant">optional</span>
        ) : null}
      </div>
      {children}
      {hint && !error ? (
        <p id={`${htmlFor}-hint`} className="text-body-small text-on-surface-variant">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${htmlFor}-error`} role="alert" className="text-body-small text-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
