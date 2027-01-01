"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import {
  ChatIcon,
  DeviceIcon,
  SettingsLinkRow,
  ShieldIcon,
  UserIcon,
} from "@/components/settings-hub";
import {
  settingsSectionHref,
  type SettingsIndexGroup,
  type SettingsIconName,
} from "@/components/settings-model";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import {
  AlertIcon,
  BellIcon,
  ChevronLeftIcon,
  ClockIcon,
  CloseIcon,
  DownloadIcon,
  EyeIcon,
  FileIcon,
  SearchIcon,
  SendIcon,
  SettingsIcon as SettingsGlyphIcon,
} from "@/components/ui/icons";
import { useI18n } from "@/lib/i18n";
const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

export function useIsDesktopViewport(): boolean {
  const [desktop, setDesktop] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const query = window.matchMedia("(min-width: 768px)");
    const update = () => setDesktop(query.matches);
    update();
    if (typeof query.addEventListener === "function") {
      query.addEventListener("change", update);
      return () => query.removeEventListener("change", update);
    }
    query.addListener(update);
    return () => query.removeListener(update);
  }, []);

  return desktop;
}

/**
 * Native settings screens replace the workspace MobileBar with their own 54px
 * header. ControlRoom owns the shared bar, so hide it only while a settings
 * screen is mounted and only below the md breakpoint.
 */
export function SettingsRouteStyle() {
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.ppipacSettings = "true";
    return () => {
      delete root.dataset.ppipacSettings;
    };
  }, []);

  return (
    <style>{`@media (max-width: 767px) {
      html[data-ppipac-settings="true"] .app-shell header.md\\:hidden {
        display: none !important;
      }
    }`}</style>
  );
}

export function SettingsIcon({
  name,
  className = "h-6 w-6",
}: {
  name: SettingsIconName;
  className?: string;
}) {
  switch (name) {
    case "user":
      return <UserIcon className={className} />;
    case "shield":
      return <ShieldIcon className={className} />;
    case "chat":
      return <ChatIcon className={className} />;
    case "eye":
      return <EyeIcon className={className} />;
    case "bell":
      return <BellIcon className={className} />;
    case "settings":
      return <SettingsGlyphIcon className={className} />;
    case "clock":
      return <ClockIcon className={className} />;
    case "download":
      return <DownloadIcon className={className} />;
    case "send":
      return <SendIcon className={className} />;
    case "device":
      return <DeviceIcon className={className} />;
    case "file":
      return <FileIcon className={className} />;
    case "alert":
      return <AlertIcon className={className} />;
  }
}

/** Native 54px settings header: back IconButton + section title + hairline. */
export function SettingsMobileHeader({
  title,
  titleId,
  backHref,
  backLabel,
}: {
  title: string;
  titleId?: string;
  backHref: string;
  backLabel: string;
}) {
  return (
    <>
      <header className="flex min-h-[54px] shrink-0 items-center gap-1.5 px-1 pt-[var(--safe-top)]">
        <Link
          href={backHref}
          aria-label={backLabel}
          title={backLabel}
          className={`inline-grid h-11 w-11 shrink-0 place-items-center rounded-xl text-ink transition-colors hover:bg-paper-sunk active:opacity-60 ${FOCUS_RING}`}
        >
          <ChevronLeftIcon className="h-5 w-5" />
        </Link>
        <h1 id={titleId} className="yord-section min-w-0 flex-1 truncate">
          {title}
        </h1>
      </header>
      <div className="h-px shrink-0 bg-rule" aria-hidden="true" />
    </>
  );
}

/** Native search pill row: 48px raised track flush between hairlines. */
export function SettingsMobileSearch({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="shrink-0 px-5 py-2.5">
      <div className="flex min-h-12 items-center gap-1.5 rounded-pill border border-rule bg-paper-sunk pr-1.5 pl-3.5 focus-within:ring-2 focus-within:ring-signal focus-within:ring-offset-2 focus-within:ring-offset-paper">
        <span
          aria-hidden="true"
          className="grid h-8 w-[26px] shrink-0 place-items-center text-moss"
        >
          <SearchIcon className="h-[18px] w-[18px]" />
        </span>
        <input
          type="search"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-label={t("settings.searchPlaceholder")}
          aria-describedby="settings-mobile-search-hint"
          placeholder={t("settings.searchPlaceholder")}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className="min-h-11 min-w-0 flex-1 bg-transparent text-[15px] leading-[21px] text-ink outline-none placeholder:text-moss [&::-webkit-search-cancel-button]:hidden"
        />
        <span id="settings-mobile-search-hint" className="sr-only">
          {t("settings.searchHint")}
        </span>
        {value.length > 0 ? (
          <IconButton
            label={t("settings.searchClear")}
            icon={<CloseIcon className="h-4 w-4" />}
            onClick={() => onChange("")}
            className="rounded-full"
          />
        ) : null}
      </div>
    </div>
  );
}

/** Native settings index body: grouped 56px rows with icon/title/value/chevron. */
export function SettingsMobileIndex({
  groups,
  query,
  onQueryChange,
  version,
}: {
  groups: readonly SettingsIndexGroup[];
  query: string;
  onQueryChange: (value: string) => void;
  version: string;
}) {
  const { t } = useI18n();
  const trimmed = query.trim();

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-[18px] px-5 pt-[22px] pb-[calc(40px+var(--safe-bottom))]">
        {groups.length === 0 ? (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-col items-start gap-2.5 py-2"
          >
            <span
              className="block h-0.5 w-[26px] rounded-full bg-signal"
              aria-hidden="true"
            />
            <p className="yord-section text-[20px] leading-[26px]">
              {t("settings.searchNoMatchTitle")}
            </p>
            <p className="yord-meta">
              {t("settings.searchNoMatchBody", { query: trimmed })}
            </p>
            <Button
              variant="secondary"
              size="sm"
              className="mt-1"
              onClick={() => onQueryChange("")}
            >
              {t("settings.searchClear")}
            </Button>
          </div>
        ) : (
          groups.map((group, groupIndex) => (
            <div key={group.group.id} className="flex flex-col gap-[18px]">
              {groupIndex > 0 ? (
                <hr className="yord-divider" aria-hidden="true" />
              ) : null}
              <section className="flex flex-col gap-[7px]">
                <h2 className="yord-label">{group.title}</h2>
                <div className="yord-row-list">
                  {group.rows.map((row) => (
                    <SettingsLinkRow
                      key={row.meta.id}
                      href={settingsSectionHref(row.meta.id)}
                      label={row.title}
                      value={row.value}
                      icon={
                        <SettingsIcon
                          name={row.meta.icon}
                          className="h-6 w-6"
                        />
                      }
                      danger={row.meta.danger}
                    />
                  ))}
                </div>
              </section>
            </div>
          ))
        )}
        <p className="yord-micro pt-1.5">{`ppipac ${version} · web`}</p>
      </div>
    </div>
  );
}
