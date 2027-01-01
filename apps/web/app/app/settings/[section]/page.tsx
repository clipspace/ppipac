"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";

import { RequireAuth } from "@/components/auth/require-auth";
import { ControlRoom } from "@/components/control-room";
import {
  SettingsLogoutDialog,
  settingsCatalogSection,
  useSettingsCatalog,
} from "@/components/settings-catalog";
import {
  SettingsMobileHeader,
  SettingsRouteStyle,
} from "@/components/settings-mobile";
import {
  isSettingsSectionId,
  type SettingsSectionId,
} from "@/components/settings-model";
import { useI18n } from "@/lib/i18n";

export default function SettingsSectionPage() {
  return (
    <RequireAuth>
      <ControlRoom>
        <SettingsSectionRoute />
      </ControlRoom>
    </RequireAuth>
  );
}

function SettingsSectionRoute() {
  const params = useParams<{ section?: string | string[] }>();
  const router = useRouter();
  const raw = Array.isArray(params.section)
    ? params.section[0]
    : params.section;
  const id = raw && isSettingsSectionId(raw) ? raw : null;

  useEffect(() => {
    if (!id) router.replace("/app/settings");
  }, [id, router]);

  if (!id) return null;
  return <SettingsSectionBody id={id} />;
}

function SettingsSectionBody({ id }: { id: SettingsSectionId }) {
  const { t } = useI18n();
  const router = useRouter();
  const [logoutOpen, setLogoutOpen] = useState(false);
  const { sections } = useSettingsCatalog(() => setLogoutOpen(true));
  const section = settingsCatalogSection(sections, id);

  // Drive OAuth lands on the index with ?drive=…; keep its one-shot notice
  // on the Backup section even when a stale link names another section.
  useEffect(() => {
    if (!section) {
      router.replace("/app/settings");
      return;
    }
    if (id !== "backup" && new URLSearchParams(window.location.search).has("drive")) {
      router.replace(
        `/app/settings/backup${window.location.search}${window.location.hash}`,
      );
    }
  }, [id, router, section]);

  // Old #anchor links redirect here; scroll the inner container to the target
  // id once the section body has painted.
  useEffect(() => {
    function scrollToHash() {
      const hash = decodeURIComponent(
        window.location.hash.replace(/^#/, ""),
      ).trim();
      if (!hash) return;
      const target = document.getElementById(hash);
      const scroller = document.getElementById("settings-section-scroll");
      if (!target || !scroller) return;
      const reduce = window.matchMedia?.(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      window.requestAnimationFrame(() => {
        const top =
          target.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top +
          scroller.scrollTop -
          16;
        scroller.scrollTo({
          top: Math.max(0, top),
          behavior: reduce ? "auto" : "smooth",
        });
      });
    }
    scrollToHash();
    window.addEventListener("hashchange", scrollToHash);
    return () => window.removeEventListener("hashchange", scrollToHash);
  }, [id]);

  if (!section) return null;

  return (
    <>
      <SettingsRouteStyle />
      <div className="flex min-h-0 flex-1 flex-col bg-paper">
        <SettingsMobileHeader
          title={section.title}
          titleId={section.titleId}
          backHref="/app/settings"
          backLabel={t("common.back")}
        />
        <div
          id="settings-section-scroll"
          className="min-h-0 flex-1 overflow-y-auto"
        >
          <div
            id={`settings-section-${section.id}`}
            className="mx-auto w-full max-w-3xl px-5 pt-[22px] pb-[calc(40px+var(--safe-bottom))] md:px-8 md:pt-6"
          >
            <div className={section.bodyClassName ?? "px-1 pt-2 pb-1"}>
              {section.body}
            </div>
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
