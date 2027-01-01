"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { RequireAuth } from "@/components/auth/require-auth";
import { ControlRoom } from "@/components/control-room";
import {
  SettingsLogoutDialog,
  useSettingsCatalog,
} from "@/components/settings-catalog";
import {
  SettingsIcon,
  SettingsMobileHeader,
  SettingsMobileIndex,
  SettingsMobileSearch,
  SettingsRouteStyle,
  useIsDesktopViewport,
} from "@/components/settings-mobile";
import {
  filterSettingsIndexGroups,
  settingsSectionFromHash,
} from "@/components/settings-model";
import { Button } from "@/components/ui/button";
import { ChevronLeftIcon, CloseIcon, SearchIcon } from "@/components/ui/icons";
import { IconButton } from "@/components/ui/icon-button";
import { useI18n } from "@/lib/i18n";

const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? "0.1.0";
const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

export default function SettingsPage() {
  return (
    <RequireAuth>
      <ControlRoom>
        <SettingsBody />
      </ControlRoom>
    </RequireAuth>
  );
}

function SettingsBody() {
  const { t } = useI18n();
  const router = useRouter();
  const desktop = useIsDesktopViewport();
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState("account");
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickyRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const { groups, indexGroups } = useSettingsCatalog(() =>
    setLogoutOpen(true),
  );

  // Legacy in-page anchors and Drive OAuth query callbacks now live on the
  // section route. Redirect before painting so old links keep working.
  useEffect(() => {
    function redirectLegacyTarget() {
      const search = window.location.search;
      const params = new URLSearchParams(search);
      if (params.has("drive")) {
        router.replace(
          `/app/settings/backup${search}${window.location.hash}`,
        );
        return;
      }
      const section = settingsSectionFromHash(window.location.hash);
      if (section) {
        router.replace(
          `/app/settings/${section}${search}${window.location.hash}`,
        );
      }
    }
    redirectLegacyTarget();
    window.addEventListener("hashchange", redirectLegacyTarget);
    return () =>
      window.removeEventListener("hashchange", redirectLegacyTarget);
  }, [router]);

  const visibleIndexGroups = filterSettingsIndexGroups(indexGroups, query);
  const visibleIds = new Set(
    visibleIndexGroups.flatMap((group) =>
      group.rows.map((row) => row.meta.id),
    ),
  );
  const visibleDesktopGroups = groups
    .map((group) => ({
      ...group,
      sections: group.sections.filter((section) =>
        visibleIds.has(section.id),
      ),
    }))
    .filter((group) => group.sections.length > 0);
  const trimmedQuery = query.trim();
  const filteredSectionCount = visibleDesktopGroups.reduce(
    (count, group) => count + group.sections.length,
    0,
  );

  function clearSearch() {
    setQuery("");
    searchRef.current?.focus();
  }

  function scrollToSection(sectionId: string, headingId?: string) {
    const root = scrollRef.current;
    const target =
      (headingId ? document.getElementById(headingId) : null) ??
      document.getElementById(`settings-section-${sectionId}`);
    if (!root || !target) return;
    setActive(sectionId);
    const offset = (stickyRef.current?.offsetHeight ?? 108) + 12;
    const top =
      target.getBoundingClientRect().top -
      root.getBoundingClientRect().top +
      root.scrollTop -
      offset;
    const reduce = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    root.scrollTo({
      top: Math.max(0, top),
      behavior: reduce ? "auto" : "smooth",
    });
  }

  if (!desktop) {
    return (
      <>
        <SettingsRouteStyle />
        <div className="flex min-h-0 flex-1 flex-col bg-paper">
          <SettingsMobileHeader
            title={t("settings.title")}
            backHref="/app"
            backLabel={t("common.back")}
          />
          <SettingsMobileSearch value={query} onChange={setQuery} />
          <div className="h-px shrink-0 bg-rule" aria-hidden="true" />
          <SettingsMobileIndex
            groups={visibleIndexGroups}
            query={query}
            onQueryChange={setQuery}
            version={APP_VERSION}
          />
        </div>
        <SettingsLogoutDialog
          open={logoutOpen}
          onClose={() => setLogoutOpen(false)}
        />
      </>
    );
  }

  return (
    <>
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto bg-paper"
      >
        <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col">
          <div
            ref={stickyRef}
            className="sticky top-0 z-30 border-b border-rule bg-paper"
          >
            <header className="flex min-h-14 items-center gap-2 px-3 pt-[env(safe-area-inset-top)] sm:px-6">
              <Link
                href="/app"
                aria-label={t("common.back")}
                title={t("common.back")}
                className={`inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-xl px-2 text-moss transition-colors hover:bg-paper-sunk hover:text-ink active:scale-[0.97] sm:px-3 ${FOCUS_RING}`}
              >
                <ChevronLeftIcon className="h-5 w-5 shrink-0" />
                <span className="hidden text-meta whitespace-nowrap sm:inline">
                  {t("common.back")}
                </span>
              </Link>
              <div className="min-w-0 flex-1">
                <h1 className="yord-title truncate">{t("settings.title")}</h1>
              </div>
            </header>

            <nav
              aria-label={t("settings.title")}
              className="flex gap-2 overflow-x-auto px-4 pb-2.5 [scrollbar-width:none] sm:px-6 [&::-webkit-scrollbar]:hidden"
            >
              {visibleDesktopGroups.flatMap((group) =>
                group.sections.map((section) => {
                  const isActive = section.id === active;
                  return (
                    <button
                      key={section.id}
                      type="button"
                      onClick={() =>
                        scrollToSection(section.id, section.titleId)
                      }
                      aria-current={isActive ? "true" : undefined}
                      className={[
                        "inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-meta font-medium transition-colors active:opacity-70",
                        FOCUS_RING,
                        isActive
                          ? "border-transparent bg-signal text-accent-ink"
                          : "border-rule bg-paper-sunk text-moss hover:border-edge hover:text-ink",
                      ].join(" ")}
                    >
                      <span
                        aria-hidden="true"
                        className="grid place-items-center"
                      >
                        <SettingsIcon
                          name={section.icon}
                          className="h-4 w-4"
                        />
                      </span>
                      {section.title}
                    </button>
                  );
                }),
              )}
            </nav>
          </div>

          <div className="flex-1 px-5 pt-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:px-8 sm:pt-5">
            <p className="yord-meta">{t("settings.lede")}</p>

            <div className="mt-3 flex items-center gap-1.5 rounded-pill border border-rule bg-paper-sunk pr-1 pl-3.5 transition-colors focus-within:ring-2 focus-within:ring-signal focus-within:ring-offset-2 focus-within:ring-offset-paper">
              <SearchIcon
                className="h-[18px] w-[18px] shrink-0 text-moss"
                aria-hidden="true"
              />
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label={t("settings.searchPlaceholder")}
                aria-describedby="settings-desktop-search-hint"
                placeholder={t("settings.searchPlaceholder")}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="min-h-12 min-w-0 flex-1 bg-transparent text-[15px] leading-[21px] text-ink outline-none placeholder:text-moss [&::-webkit-search-cancel-button]:hidden"
              />
              <span id="settings-desktop-search-hint" className="sr-only">
                {t("settings.searchHint")}
              </span>
              {query.length > 0 ? (
                <IconButton
                  label={t("settings.searchClear")}
                  icon={<CloseIcon className="h-4 w-4" />}
                  onClick={clearSearch}
                  className="rounded-full"
                />
              ) : null}
            </div>

            {trimmedQuery && filteredSectionCount === 0 ? (
              <p className="sr-only" role="status" aria-live="polite">
                {t("settings.searchNoMatchTitle")}
              </p>
            ) : null}

            <div
              className="mt-5 space-y-8"
              hidden={visibleDesktopGroups.length === 0}
            >
              {visibleDesktopGroups.map((group) => (
                <div key={group.group.id} className="space-y-2">
                  <h2 className="yord-label px-1">{group.title}</h2>
                  <div className="divide-y divide-rule border-y border-rule">
                    {group.sections.map((section) => (
                      <section
                        key={section.id}
                        id={`settings-section-${section.id}`}
                        data-settings-section={section.id}
                        aria-labelledby={section.titleId}
                        className="scroll-mt-36 py-4"
                      >
                        <header className="flex min-h-11 items-center gap-3 px-1">
                          <span
                            className={`yord-row-icon ${
                              section.danger ? "text-danger" : ""
                            }`}
                            aria-hidden="true"
                          >
                            <SettingsIcon
                              name={section.icon}
                              className="h-5 w-5"
                            />
                          </span>
                          <h2
                            id={section.titleId}
                            className={`yord-section min-w-0 flex-1 scroll-mt-36 truncate ${
                              section.danger ? "text-danger" : ""
                            }`}
                          >
                            {section.title}
                          </h2>
                        </header>
                        <div
                          className={
                            section.bodyClassName ?? "px-1 pt-2 pb-1"
                          }
                        >
                          {section.body}
                        </div>
                      </section>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {visibleDesktopGroups.length === 0 ? (
              <div
                className="mt-10 flex max-w-[330px] flex-col items-start gap-2.5 py-8"
                role="status"
                aria-live="polite"
              >
                <span
                  className="block h-0.5 w-[26px] rounded-full bg-signal"
                  aria-hidden="true"
                />
                <p className="yord-title text-[23px] leading-[32px]">
                  {t("settings.searchNoMatchTitle")}
                </p>
                <p className="yord-body text-moss">
                  {t("settings.searchNoMatchBody", { query: trimmedQuery })}
                </p>
                <Button
                  variant="secondary"
                  size="sm"
                  className="mt-2"
                  onClick={clearSearch}
                >
                  {t("settings.searchClear")}
                </Button>
              </div>
            ) : null}

            <p className="yord-micro mt-8">
              ppipac {APP_VERSION} · web
            </p>
          </div>
        </div>
      </div>

      <SettingsLogoutDialog
        open={logoutOpen}
        onClose={() => setLogoutOpen(false)}
      />
    </>
  );
}
