"use client";

import Link from "next/link";
import type { ReactNode, SVGProps } from "react";

import { ChevronRightIcon } from "@/components/ui/icons";

type IconProps = SVGProps<SVGSVGElement>;

function base(props: IconProps) {
  return {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.6,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    focusable: "false" as const,
    ...props,
  };
}

/** Settings-local pictograms not carried by the shared icon set yet. */
export function UserIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" />
    </svg>
  );
}

export function ChatIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M4.5 6.5h15v9.5h-8l-4.2 3.2V16H4.5z" />
      <path d="M8.5 10.2h7M8.5 12.8h4.5" />
    </svg>
  );
}

export function ShieldIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M12 3.5 19 6v5.5c0 4.2-2.9 7.5-7 8.9-4.1-1.4-7-4.7-7-8.9V6z" />
    </svg>
  );
}

export function DeviceIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <rect x="3.5" y="5" width="17" height="11" rx="1.5" />
      <path d="M9 20h6M12 16v4" />
    </svg>
  );
}

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

const ROW_BASE =
  `yord-row min-h-14 w-full text-left transition-colors ${FOCUS_RING}`;

function RowIcon({ icon, danger }: { icon?: ReactNode; danger?: boolean }) {
  if (!icon) return null;
  return (
    <span
      className={`yord-row-icon ${danger ? "text-danger" : ""}`}
      aria-hidden="true"
    >
      {icon}
    </span>
  );
}

function RowChevron({ danger }: { danger?: boolean }) {
  return (
    <ChevronRightIcon
      className={`h-4 w-4 shrink-0 ${danger ? "text-danger" : "text-moss"}`}
      aria-hidden="true"
    />
  );
}

function RowCopy({
  label,
  subtitle,
  labelId,
}: {
  label: ReactNode;
  subtitle?: ReactNode;
  labelId?: string;
}) {
  return (
    <span className="yord-row-copy">
      <span id={labelId} className="yord-row-title">
        {label}
      </span>
      {subtitle ? <span className="yord-row-subtitle">{subtitle}</span> : null}
    </span>
  );
}

export interface SettingsSectionCardProps {
  /** Stable key used by the jump navigation and scroll spy. */
  id: string;
  /** Heading id kept alongside the old in-page anchors. */
  titleId: string;
  title: string;
  icon: ReactNode;
  hidden?: boolean;
  danger?: boolean;
  bodyClassName?: string;
  children: ReactNode;
}

/** One grouped settings cluster: hairline header with icon, padded body. */
export function SettingsSectionCard({
  id,
  titleId,
  title,
  icon,
  hidden = false,
  danger = false,
  bodyClassName = "px-4 py-4 sm:px-5 sm:py-5",
  children,
}: SettingsSectionCardProps) {
  return (
    <section
      id={`settings-section-${id}`}
      data-settings-section={id}
      aria-labelledby={titleId}
      hidden={hidden}
      className="scroll-mt-36"
    >
      <div className="yord-panel overflow-hidden">
        <header className="flex min-h-14 items-center gap-3 border-b border-rule px-4 py-3 sm:px-5">
          <span
            className={`yord-row-icon [&_svg]:h-5 [&_svg]:w-5 ${
              danger ? "text-danger" : ""
            }`}
            aria-hidden="true"
          >
            {icon}
          </span>
          <h2
            id={titleId}
            className={`yord-section min-w-0 flex-1 scroll-mt-36 truncate ${
              danger ? "text-danger" : ""
            }`}
          >
            {title}
          </h2>
        </header>
        <div className={bodyClassName}>{children}</div>
      </div>
    </section>
  );
}

/** Plain section label inside a cluster, matching mobile's AppText label. */
export function SettingsSubheading({
  id,
  children,
  className = "",
}: {
  id?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <h3
      id={id}
      className={`yord-label scroll-mt-36 ${className}`}
    >
      {children}
    </h3>
  );
}

export interface SettingsRowProps {
  label: string;
  subtitle?: string;
  value?: string;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  labelId?: string;
}

export function SettingsLinkRow({
  href,
  label,
  subtitle,
  value,
  icon,
  danger,
  labelId,
}: SettingsRowProps & { href: string }) {
  return (
    <Link href={href} className={ROW_BASE}>
      <RowIcon icon={icon} danger={danger} />
      <RowCopy label={label} subtitle={subtitle} labelId={labelId} />
      {value ? <span className="yord-row-value">{value}</span> : null}
      <RowChevron danger={danger} />
    </Link>
  );
}

export function SettingsActionRow({
  onPress,
  label,
  subtitle,
  value,
  icon,
  danger,
  disabled,
  labelId,
  ariaHasPopup,
}: SettingsRowProps & {
  onPress: () => void;
  ariaHasPopup?: "dialog" | "menu";
}) {
  return (
    <button
      type="button"
      onClick={onPress}
      disabled={disabled}
      aria-haspopup={ariaHasPopup}
      className={`${ROW_BASE} disabled:cursor-not-allowed`}
    >
      <RowIcon icon={icon} danger={danger} />
      <RowCopy label={label} subtitle={subtitle} labelId={labelId} />
      {value ? <span className="yord-row-value">{value}</span> : null}
      <RowChevron danger={danger} />
    </button>
  );
}

/** A static key/value line inside a settings `<dl>`. */
export function SettingsInfoRow({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
      <dt className="yord-meta">{label}</dt>
      <dd
        className={
          mono
            ? "min-w-0 max-w-full break-all text-right text-micro leading-[0.95rem] text-moss"
            : "min-w-0 text-right text-[15px] leading-[21px] text-ink tabular-nums"
        }
      >
        {value}
      </dd>
    </div>
  );
}
