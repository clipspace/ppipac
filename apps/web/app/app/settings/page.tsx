"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { RequireAuth } from "@/components/auth/require-auth";
import { AppearancePicker } from "@/components/appearance-picker";
import { ConnectionsPanel } from "@/components/connections-panel";
import { ControlRoom } from "@/components/control-room";
import { DriveBackupSettings } from "@/components/drive-backup-settings";
import { DisplayNameSettings } from "@/components/display-name-settings";
import { ExportBackup } from "@/components/export-backup";
import { InstanceSettings } from "@/components/instance-settings";
import { LegalLinks } from "@/components/legal/legal-links";
import { LanguageSwitcher } from "@/components/language-switcher";
import { NotificationSoundToggle } from "@/components/notification-sound-toggle";
import { PreferencesPanel } from "@/components/preferences-panel";
import { SecretSettings } from "@/components/secret-settings";
import { ServerBackupNotice } from "@/components/server-backup-actions";
import { SettingsAutomationSection } from "@/components/settings-automation";
import { SettingsChatsSyncSection } from "@/components/settings-chats-sync";
import { SettingsFeedbackSection } from "@/components/settings-feedback";
import { SettingsGenZControls } from "@/components/settings-gen-z";
import {
  ChatIcon,
  DeviceIcon,
  SettingsInfoRow,
  SettingsSubheading,
  ShieldIcon,
  UserIcon,
} from "@/components/settings-hub";
import { TranslationFeedback } from "@/components/translation-feedback";
import { useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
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
  LockIcon,
  SearchIcon,
  SendIcon,
  SettingsIcon,
} from "@/components/ui/icons";
import { UnsentWarning } from "@/components/unsent-warning";
import { formatFullTimestamp } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { userRole } from "@/lib/instance";

const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? "0.1.0";
const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

const SECTION_IDS = new Set([
  "account",
  "security",
  "chats",
  "appearance",
  "notifications",
  "preferences",
  "automation",
  "backup",
  "feedback",
  "language",
  "instance",
  "legal",
  "danger",
]);

/* Old and current in-page anchors keep working. */
const HASH_TO_SECTION: Record<string, string> = {
  "account-settings-title": "account",
  "security-settings-title": "security",
  "secret-settings-title": "security",
  "storage-settings-title": "security",
  "vault-settings-title": "security",
  "chats-sync-settings-title": "chats",
  "sources-settings-title": "chats",
  "appearance-settings-title": "appearance",
  "sound-settings-title": "notifications",
  "notifications-settings-title": "notifications",
  "preferences-settings-title": "preferences",
  "automation-settings-title": "automation",
  "backup-settings-title": "backup",
  "export-settings-title": "backup",
  "drive-backup-settings-title": "backup",
  "feedback-settings-title": "feedback",
  "language-settings-title": "language",
  "instance-settings-title": "instance",
  "legal-settings-title": "legal",
  "danger-settings-title": "danger",
  "settings-section-account": "account",
  "settings-section-security": "security",
  "settings-section-chats": "chats",
  "settings-section-appearance": "appearance",
  "settings-section-notifications": "notifications",
  "settings-section-preferences": "preferences",
  "settings-section-automation": "automation",
  "settings-section-backup": "backup",
  "settings-section-feedback": "feedback",
  "settings-section-language": "language",
  "settings-section-instance": "instance",
  "settings-section-legal": "legal",
  "settings-section-danger": "danger",
};

const VISIBLE_HASH_IDS = new Set([
  "account-settings-title",
  "security-settings-title",
  "chats-sync-settings-title",
  "sources-settings-title",
  "appearance-settings-title",
  "sound-settings-title",
  "preferences-settings-title",
  "automation-settings-title",
  "backup-settings-title",
  "export-settings-title",
  "drive-backup-settings-title",
  "feedback-settings-title",
  "language-settings-title",
  "legal-settings-title",
  "danger-settings-title",
]);

function normalizeSearchText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

interface SectionDefinition {
  id: string;
  titleId: string;
  title: string;
  icon: ReactNode;
  keywords: readonly string[];
  danger?: boolean;
  bodyClassName?: string;
  body: ReactNode;
}

interface SectionGroup {
  id: string;
  label: string;
  sections: SectionDefinition[];
}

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
  const { user, storageMode, locked, lock, logout } = useAuth();
  const { t } = useI18n();
  const router = useRouter();
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState("account");
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickyRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const isOwner = userRole(user) === "owner";

  const groups = useMemo<SectionGroup[]>(() => {
    const personal: SectionDefinition[] = [
      {
        id: "account",
        titleId: "account-settings-title",
        title: t("settings.account"),
        icon: <UserIcon />,
        keywords: [
          "account",
          "profile",
          "display name",
          "username",
          "login",
          "storage",
          "created",
          "account id",
          "session",
        ],
        body: (
          <div className="space-y-5">
            <DisplayNameSettings />
            <dl className="yord-row-list border-t border-rule">
              <SettingsInfoRow
                label={t("auth.username")}
                value={user?.username ?? "—"}
              />
              <SettingsInfoRow
                label={t("settings.storageMode")}
                value={
                  storageMode === "plain" ? t("auth.plain") : t("auth.encrypted")
                }
              />
              <SettingsInfoRow
                label={t("settings.accountCreated")}
                value={user ? formatFullTimestamp(user.created_at) : "—"}
              />
              <SettingsInfoRow
                label={t("settings.accountId")}
                value={user?.id ?? "—"}
                mono
              />
            </dl>
            <p className="yord-meta">{t("settings.sessionNote")}</p>
          </div>
        ),
      },
      {
        id: "security",
        titleId: "security-settings-title",
        title: "Security",
        icon: <ShieldIcon />,
        keywords: [
          "security",
          "password",
          "pin",
          "vault",
          "lock",
          "lock now",
          "encryption",
          "storage mode",
          "plain",
          "encrypted",
          "auto-lock",
        ],
        body: (
          <div className="space-y-6">
            <div className="space-y-2">
              <SettingsSubheading>{t("secret.title")}</SettingsSubheading>
              <div className="[&>section]:py-0 [&>section>h2]:sr-only">
                <SecretSettings />
              </div>
            </div>
            <div className="space-y-2 border-t border-rule pt-4">
              <SettingsSubheading id="storage-settings-title">
                {t("settings.storageAndEncryption")}
              </SettingsSubheading>
              {storageMode === "encrypted" ? (
                <div className="yord-body space-y-3 text-moss">
                  <p>{t("settings.encryptedNote1")}</p>
                  <p>{t("settings.encryptedNote2")}</p>
                  <p>{t("settings.encryptedNote3")}</p>
                  <p className="yord-notice yord-notice-warn">
                    {t("settings.noPasswordRecovery")}
                  </p>
                </div>
              ) : (
                <div className="yord-notice yord-notice-warn space-y-1">
                  <p className="font-medium text-ink">
                    {t("settings.plainTitle")}
                  </p>
                  <p className="text-moss">{t("settings.plainBody")}</p>
                </div>
              )}
            </div>
            <div className="space-y-2 border-t border-rule pt-4">
              <SettingsSubheading id="vault-settings-title">
                {t("settings.vaultAndLock")}
              </SettingsSubheading>
              <p className="yord-body text-moss">
                {storageMode === "encrypted"
                  ? locked
                    ? t("settings.vaultLockedBody")
                    : t("settings.vaultUnlockedBody")
                  : t("settings.vaultPlainBody")}
              </p>
              {storageMode === "encrypted" && !locked ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={async () => {
                    await lock();
                    router.push("/unlock");
                  }}
                >
                  <LockIcon className="h-4 w-4" />
                  {t("nav.lockNow")}
                </Button>
              ) : null}
              <p className="yord-meta">{t("settings.autoLockNote")}</p>
            </div>
          </div>
        ),
      },
      {
        id: "chats",
        titleId: "chats-sync-settings-title",
        title: "Chats & sync",
        icon: <ChatIcon />,
        keywords: [
          "chats",
          "sync",
          "sync now",
          "last sync",
          "whatsapp",
          "accounts",
          "all accounts",
          "sources",
          "connections",
          "linked",
        ],
        body: (
          <div className="space-y-5">
            <SettingsChatsSyncSection />
            <div className="space-y-2 border-t border-rule pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <SettingsSubheading id="sources-settings-title">
                  {t("settings.sourcesAndAccounts")}
                </SettingsSubheading>
                <Link
                  href="/app/sources"
                  className={`inline-flex min-h-11 items-center text-meta text-moss underline decoration-edge underline-offset-4 transition-colors hover:text-ink ${FOCUS_RING}`}
                >
                  {t("settings.openSourcesPage")}
                </Link>
              </div>
              <ConnectionsPanel compact />
            </div>
          </div>
        ),
      },
    ];

    const app: SectionDefinition[] = [
      {
        id: "appearance",
        titleId: "appearance-settings-title",
        title: t("settings.appearance.title"),
        icon: <EyeIcon />,
        keywords: [
          "appearance",
          "theme",
          "look",
          "palette",
          "colour",
          "color",
          "scheme",
          "light",
          "dark",
          "wallpaper",
          "avatar",
          "emoji",
          "gen z",
          "gen z mode",
          "gen z emoji memes",
          "custom emoji",
          "yord",
        ],
        bodyClassName: "px-1 pb-1 pt-1",
        body: (
          <div className="space-y-5">
            <AppearancePicker />
            <div className="border-t border-rule pt-4">
              <SettingsGenZControls />
            </div>
          </div>
        ),
      },
      {
        id: "notifications",
        titleId: "sound-settings-title",
        title: t("prefs.group.notifications"),
        icon: <BellIcon />,
        keywords: [
          "notifications",
          "sound",
          "mute",
          "blip",
          "alert",
          "vibration",
          "notification mode",
        ],
        body: (
          <div className="space-y-3">
            <p className="yord-meta">{t("settings.sound.lede")}</p>
            <div>
              <NotificationSoundToggle />
            </div>
          </div>
        ),
      },
      {
        id: "preferences",
        titleId: "preferences-settings-title",
        title: t("settings.preferences.title"),
        icon: <SettingsIcon />,
        keywords: [
          "preferences",
          "privacy",
          "read receipts",
          "typing indicators",
          "incognito",
          "archive",
          "media",
          "auto-download",
          "save to device",
          "messaging",
          "voice notes",
          "polls",
          "scheduler",
          "rules",
          "system",
          "auto-lock",
          "update channel",
        ],
        bodyClassName: "px-1 pb-1 pt-1",
        body: (
          <div className="space-y-3">
            <p className="yord-meta">{t("settings.preferences.lede")}</p>
            <div className="settings-preferences-panel">
              <PreferencesPanel />
            </div>
          </div>
        ),
      },
      {
        id: "automation",
        titleId: "automation-settings-title",
        title: "Automation",
        icon: <ClockIcon />,
        keywords: [
          "automation",
          "rules",
          "filters",
          "saved messages",
          "saved",
          "scheduled",
          "scheduled messages",
          "reminders",
        ],
        body: <SettingsAutomationSection />,
      },
      {
        id: "backup",
        titleId: "backup-settings-title",
        title: "Backup",
        icon: <DownloadIcon />,
        keywords: [
          "backup",
          "export",
          "download",
          "json",
          "encrypted",
          "google drive",
          "drive",
          "restore",
          "offload",
          "server backup",
        ],
        body: (
          <div className="space-y-6">
            <div className="space-y-2">
              <SettingsSubheading id="export-settings-title">
                {t("settings.export.title")}
              </SettingsSubheading>
              <ServerBackupNotice />
              <ExportBackup />
            </div>
            <div className="space-y-2 border-t border-rule pt-4">
              <SettingsSubheading id="drive-backup-settings-title">
                {t("settings.backupDrive.title")}
              </SettingsSubheading>
              <p className="yord-meta">{t("settings.backupDrive.lede")}</p>
              <DriveBackupSettings />
            </div>
          </div>
        ),
      },
      {
        id: "feedback",
        titleId: "feedback-settings-title",
        title: "Feedback",
        icon: <SendIcon />,
        keywords: [
          "feedback",
          "send feedback",
          "bug",
          "idea",
          "email",
          "contact",
          "author",
          "translation",
        ],
        body: <SettingsFeedbackSection />,
      },
    ];

    const advanced: SectionDefinition[] = [
      {
        id: "language",
        titleId: "language-settings-title",
        title: t("settings.language"),
        icon: <DeviceIcon />,
        keywords: [
          "language",
          "locale",
          "translation",
          "translate",
          "interface language",
          "device",
          "about",
          "version",
        ],
        body: (
          <div className="space-y-4">
            <p className="yord-meta">{t("settings.languageLede")}</p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
              <LanguageSwitcher labelKey="settings.interfaceLanguage" />
              <TranslationFeedback />
            </div>
            <p className="yord-meta">{t("settings.languageHint")}</p>
          </div>
        ),
      },
    ];

    if (isOwner) {
      advanced.push({
        id: "instance",
        titleId: "instance-section-title",
        title: "Instance",
        icon: <SettingsIcon />,
        keywords: [
          "instance",
          "server",
          "owner",
          "registration",
          "max users",
          "public domain",
        ],
        body: (
          <div className="[&>section]:py-0 [&>section>div:first-child>h2]:sr-only">
            <InstanceSettings />
          </div>
        ),
      });
    }

    advanced.push(
      {
        id: "legal",
        titleId: "legal-settings-title",
        title: t("settings.legalAndSource"),
        icon: <FileIcon />,
        keywords: [
          "legal",
          "privacy policy",
          "terms",
          "source",
          "license",
          "imprint",
        ],
        body: (
          <div className="space-y-3">
            <p className="yord-body max-w-[65ch] text-moss">
              {t("settings.legalBody")}
            </p>
            <LegalLinks className="mt-1 [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center [&_a]:text-meta" />
          </div>
        ),
      },
      {
        id: "danger",
        titleId: "danger-settings-title",
        title: t("settings.dangerTitle"),
        icon: <AlertIcon />,
        danger: true,
        keywords: ["danger", "log out", "logout", "sign out", "leave", "session"],
        body: (
          <div className="space-y-3">
            <p className="yord-body text-moss">{t("settings.dangerBody")}</p>
            <Button
              variant="danger"
              onClick={() => setLogoutOpen(true)}
            >
              {t("settings.logOut")}
            </Button>
          </div>
        ),
      },
    );

    return [
      { id: "personal", label: "Personal", sections: personal },
      { id: "app", label: "App", sections: app },
      { id: "advanced", label: "Advanced", sections: advanced },
    ];
  }, [isOwner, locked, lock, router, storageMode, t, user]);

  const allSections = useMemo(
    () => groups.flatMap((group) => group.sections),
    [groups],
  );

  const searchTokens = normalizeSearchText(query).split(/\s+/).filter(Boolean);
  const matches = new Map<string, boolean>();
  for (const section of allSections) {
    const haystack = normalizeSearchText(
      `${section.title} ${section.keywords.join(" ")}`,
    );
    matches.set(
      section.id,
      searchTokens.every((token) => haystack.includes(token)),
    );
  }
  const visibleSections = allSections.filter(
    (section) => matches.get(section.id) === true,
  );
  const activeId = visibleSections.some((section) => section.id === active)
    ? active
    : (visibleSections[0]?.id ?? "");
  const trimmedQuery = query.trim();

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
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    root.scrollTo({
      top: Math.max(0, top),
      behavior: reduce ? "auto" : "smooth",
    });
  }

  useEffect(() => {
    function scrollToHash() {
      const hash = window.location.hash.replace(/^#/, "");
      if (!hash) return;
      const sectionId = HASH_TO_SECTION[hash];
      if (!sectionId || !SECTION_IDS.has(sectionId)) return;
      if (!document.getElementById(`settings-section-${sectionId}`)) return;
      setQuery("");
      window.requestAnimationFrame(() => {
        scrollToSection(
          sectionId,
          VISIBLE_HASH_IDS.has(hash) ? hash : undefined,
        );
      });
    }
    scrollToHash();
    window.addEventListener("hashchange", scrollToHash);
    return () => window.removeEventListener("hashchange", scrollToHash);
    // Intentionally once on mount; scrollToSection reads current refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const root = scrollRef.current;
    if (!root || typeof IntersectionObserver === "undefined") return;
    const elements = Array.from(
      root.querySelectorAll<HTMLElement>("[data-settings-section]"),
    ).filter((element) => !element.hidden);
    if (elements.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort(
            (a, b) =>
              a.boundingClientRect.top - b.boundingClientRect.top,
          );
        const first = visible[0]?.target.getAttribute("data-settings-section");
        if (first) setActive(first);
      },
      { root, rootMargin: "-112px 0px -60% 0px", threshold: 0 },
    );
    elements.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [query, isOwner]);

  function clearSearch() {
    setQuery("");
    searchRef.current?.focus();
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
              aria-label="Settings sections"
              className="flex gap-2 overflow-x-auto px-4 pb-2.5 [scrollbar-width:none] sm:px-6 [&::-webkit-scrollbar]:hidden"
            >
              {visibleSections.map((section) => {
                const isActive = section.id === activeId;
                return (
                  <button
                    key={section.id}
                    type="button"
                    onClick={() => scrollToSection(section.id)}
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
                      className="grid place-items-center [&_svg]:h-4 [&_svg]:w-4"
                    >
                      {section.icon}
                    </span>
                    {section.title}
                  </button>
                );
              })}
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
                aria-label="Search settings"
                placeholder="Search settings"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="min-h-12 min-w-0 flex-1 bg-transparent text-[15px] leading-[21px] text-ink outline-none placeholder:text-moss [&::-webkit-search-cancel-button]:hidden"
              />
              {query.length > 0 ? (
                <IconButton
                  label="Clear search"
                  icon={<CloseIcon className="h-4 w-4" />}
                  onClick={clearSearch}
                  className="rounded-full"
                />
              ) : null}
            </div>

            {trimmedQuery ? (
              <p className="sr-only" role="status" aria-live="polite">
                {visibleSections.length === 0
                  ? "No settings found"
                  : `${visibleSections.length} settings ${
                      visibleSections.length === 1 ? "section" : "sections"
                    } found`}
              </p>
            ) : null}

            <div
              className="mt-5 space-y-8"
              hidden={visibleSections.length === 0}
            >
              {groups.map((group) => {
                const groupVisible = group.sections.some(
                  (section) => matches.get(section.id) === true,
                );
                return (
                  <div
                    key={group.id}
                    className="space-y-2"
                    hidden={!groupVisible}
                  >
                    <h2 className="yord-label px-1">{group.label}</h2>
                    <div className="divide-y divide-rule border-y border-rule">
                      {group.sections.map((section) => (
                        <section
                          key={section.id}
                          id={`settings-section-${section.id}`}
                          data-settings-section={section.id}
                          aria-labelledby={section.titleId}
                          hidden={matches.get(section.id) !== true}
                          className="scroll-mt-36 py-4"
                        >
                          <header className="flex min-h-11 items-center gap-3 px-1">
                            <span
                              className={`yord-row-icon [&_svg]:h-5 [&_svg]:w-5 ${
                                section.danger ? "text-danger" : ""
                              }`}
                              aria-hidden="true"
                            >
                              {section.icon}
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
                          <div className={section.bodyClassName ?? "px-1 pt-2 pb-1"}>
                            {section.body}
                          </div>
                        </section>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            {visibleSections.length === 0 ? (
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
                  No settings match
                </p>
                <p className="yord-body text-moss">
                  Nothing matches “{trimmedQuery}”. Try another word.
                </p>
                <Button
                  variant="secondary"
                  size="sm"
                  className="mt-2"
                  onClick={clearSearch}
                >
                  Clear search
                </Button>
              </div>
            ) : null}

            <p className="yord-micro mt-8">
              ppipac {APP_VERSION} · web
            </p>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={logoutOpen}
        onClose={() => setLogoutOpen(false)}
        title={t("settings.logoutTitle")}
        description={t("settings.logoutDescription")}
        confirmLabel={t("settings.logOut")}
        tone="danger"
        onConfirm={async () => {
          await logout();
          router.replace("/login");
        }}
      >
        <UnsentWarning userId={user?.id} />
        <p className="yord-body text-moss">{t("settings.logoutDetail")}</p>
      </ConfirmDialog>
    </>
  );
}
