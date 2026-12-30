import type { ReactNode } from "react";

export const inputClass =
  "block min-h-12 w-full rounded-xl border border-edge bg-paper-raised px-3.5 py-2.5 text-base text-ink transition-colors placeholder:text-moss/80 focus-visible:border-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal/35";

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
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={htmlFor} className="text-xs font-medium text-moss">
          {label}
        </label>
        {optional ? <span className="text-2xs text-moss">optional</span> : null}
      </div>
      {children}
      {hint && !error ? (
        <p id={`${htmlFor}-hint`} className="text-xs leading-5 text-moss">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${htmlFor}-error`} role="alert" className="text-xs leading-5 text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
