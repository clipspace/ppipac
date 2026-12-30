"use client";

import type { ReactNode } from "react";

import { ChevronRightIcon, CloseIcon } from "@/components/ui/icons";
import { Switch } from "@/components/ui/switch";

export function PhoneIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path d="M6.5 3.5h3l1.5 4-2 1.5a12 12 0 0 0 6 6l1.5-2 4 1.5v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.5 5.7a2 2 0 0 1 2-2.2z" />
    </svg>
  );
}

export function CopyIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
      <path d="M15.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5" />
    </svg>
  );
}

export function UserIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20a7 7 0 0 1 14 0" />
    </svg>
  );
}

export function UsersIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <circle cx="9" cy="8" r="3" />
      <path d="M3.5 19.5a5.5 5.5 0 0 1 11 0" />
      <circle cx="16.5" cy="9" r="2.5" />
      <path d="M16 14a4.5 4.5 0 0 1 4.5 4.5" />
    </svg>
  );
}

export function LogoutIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path d="M10 4.5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h4" />
      <path d="M14 8l4 4-4 4M18 12H9" />
    </svg>
  );
}

export function ServerIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <rect x="4" y="4.5" width="16" height="6" rx="1.5" />
      <rect x="4" y="13.5" width="16" height="6" rx="1.5" />
      <path d="M7.5 7.5h.01M7.5 16.5h.01" />
    </svg>
  );
}

export function LinkIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2" />
      <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2" />
    </svg>
  );
}

export function MusicIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path d="M9 18V6l10-2v12" />
      <circle cx="6.5" cy="18" r="2.5" />
      <circle cx="16.5" cy="16" r="2.5" />
    </svg>
  );
}

export function VideoIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <rect x="3.5" y="6" width="12" height="12" rx="2" />
      <path d="m15.5 10.5 5-3v9l-5-3z" />
    </svg>
  );
}

export function DetailSection({
  title,
  action,
  children,
  className = "",
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`space-y-2 ${className}`}>
      {title || action ? (
        <div className="flex min-h-6 items-center justify-between gap-2">
          {title ? <h3 className="yord-label">{title}</h3> : <span />}
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

const ROW_BASE =
  "yord-row min-h-14 w-full justify-start gap-3 rounded-[var(--radius-control)] px-2 text-left transition-colors hover:bg-paper-sunk active:opacity-70 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-sheet)] xl:focus-visible:ring-offset-paper";

export function DetailRow({
  icon,
  title,
  subtitle,
  value,
  trailing,
  onClick,
  disabled = false,
  danger = false,
  ariaLabel,
  ariaExpanded,
  ariaHaspopup,
  titleText,
  className = "",
}: {
  icon?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  value?: ReactNode;
  trailing?: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  danger?: boolean;
  ariaLabel?: string;
  ariaExpanded?: boolean;
  ariaHaspopup?: "dialog" | "menu";
  titleText?: string;
  className?: string;
}) {
  const content = (
    <>
      {icon ? (
        <span
          className={`yord-row-icon h-6 w-6 [&_svg]:h-[21px] [&_svg]:w-[21px] ${
            danger ? "text-danger" : ""
          }`}
        >
          {icon}
        </span>
      ) : null}
      <span className="yord-row-copy flex-1">
        <span
          className={`yord-row-title ${danger ? "text-danger" : ""}`}
          title={titleText}
        >
          {title}
        </span>
        {subtitle ? (
          <span className="yord-row-subtitle">{subtitle}</span>
        ) : null}
      </span>
      {value !== undefined && value !== null ? (
        <span className="yord-row-value max-w-[45%] truncate" title={titleText}>
          {value}
        </span>
      ) : null}
      {trailing ??
        (onClick ? (
          <ChevronRightIcon
            className={`h-4 w-4 shrink-0 ${danger ? "text-danger" : "text-moss"}`}
          />
        ) : null)}
    </>
  );

  if (!onClick) {
    return (
      <div className={`${ROW_BASE} ${className}`} aria-label={ariaLabel}>
        {content}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-expanded={ariaExpanded}
      aria-haspopup={ariaHaspopup}
      className={`${ROW_BASE} ${className}`}
    >
      {content}
    </button>
  );
}

export function DetailSwitchRow({
  icon,
  label,
  hint,
  checked,
  disabled = false,
  onChange,
}: {
  icon?: ReactNode;
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="yord-row min-h-14 justify-start gap-3 px-2">
      {icon ? (
        <span className="yord-row-icon h-6 w-6 [&_svg]:h-[21px] [&_svg]:w-[21px]">
          {icon}
        </span>
      ) : null}
      <span className="yord-row-copy flex-1">
        <span className="yord-row-title">{label}</span>
        {hint ? <span className="yord-row-subtitle">{hint}</span> : null}
      </span>
      <Switch
        checked={checked}
        disabled={disabled}
        ariaLabel={label}
        onCheckedChange={onChange}
      />
    </div>
  );
}

export function DetailNotice({
  tone = "plain",
  children,
  role,
}: {
  tone?: "plain" | "danger" | "signal";
  children: ReactNode;
  role?: "alert" | "status";
}) {
  return (
    <p
      role={role}
      className={`yord-notice ${
        tone === "danger"
          ? "yord-notice-danger"
          : tone === "signal"
            ? "yord-notice-signal"
            : "yord-notice-plain"
      }`}
    >
      {children}
    </p>
  );
}

export function InlineEditor({
  value,
  onChange,
  onSave,
  onCancel,
  placeholder,
  accessibilityLabel,
  multiline = false,
  disabled = false,
}: {
  value: string;
  onChange: (next: string) => void;
  onSave: () => void;
  onCancel: () => void;
  placeholder: string;
  accessibilityLabel: string;
  multiline?: boolean;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-2 px-2">
      {multiline ? (
        <textarea
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          aria-label={accessibilityLabel}
          disabled={disabled}
          rows={3}
          className="yord-input yord-input-underline min-h-[4.5rem] w-full resize-y text-[0.9375rem] leading-6 text-ink"
        />
      ) : (
        <input
          type="text"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          aria-label={accessibilityLabel}
          disabled={disabled}
          className="yord-input yord-input-underline min-h-11 w-full text-[0.9375rem] leading-6 text-ink"
        />
      )}
      <div className="flex items-center justify-end gap-1">
        <button
          type="button"
          onClick={onCancel}
          disabled={disabled}
          className="inline-flex min-h-11 items-center justify-center rounded-xl px-3 text-ui font-medium text-moss transition-colors hover:bg-paper-sunk hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-sheet)] disabled:opacity-45 xl:focus-visible:ring-offset-paper"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onSave}
          disabled={disabled}
          className="inline-flex min-h-11 items-center justify-center rounded-xl px-3 text-ui font-medium text-signal transition-colors hover:bg-paper-sunk focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-sheet)] disabled:opacity-45 xl:focus-visible:ring-offset-paper"
        >
          Save
        </button>
      </div>
    </div>
  );
}

export function DetailActionCircle({
  icon,
  label,
  onClick,
  disabled = false,
  tone = "default",
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  tone?: "default" | "signal" | "danger";
}) {
  const toneClass =
    tone === "danger"
      ? "text-danger"
      : tone === "signal"
        ? "text-signal"
        : "text-ink";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="group flex w-[74px] shrink-0 flex-col items-center gap-1.5 rounded-[var(--radius-control)] p-0.5 text-center disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-sheet)] xl:focus-visible:ring-offset-paper"
    >
      <span
        className={`grid h-[52px] w-[52px] place-items-center rounded-full border border-edge bg-paper-raised transition-colors group-hover:bg-paper-sunk group-active:scale-[0.97] ${toneClass}`}
      >
        {icon}
      </span>
      <span className="max-w-full truncate text-[0.6875rem] leading-[0.95rem] text-moss">
        {label}
      </span>
    </button>
  );
}

export function DetailCloseButton({
  onClick,
  label = "Close details",
}: {
  onClick: () => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-moss transition-colors hover:bg-paper-sunk hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-sheet)] xl:focus-visible:ring-offset-paper"
    >
      <CloseIcon className="h-[18px] w-[18px]" />
    </button>
  );
}
