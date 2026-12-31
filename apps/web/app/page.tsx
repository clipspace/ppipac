"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { useInstance } from "@/components/instance-provider";
import {
  LandingAccentMark,
  LandingShell,
} from "@/components/landing-shell";
import { LanguageSwitcher } from "@/components/language-switcher";
import { LegalLinks } from "@/components/legal/legal-links";
import { useAuth } from "@/components/providers";
import {
  DownloadIcon,
  ExternalIcon,
  LockIcon,
  PlayIcon,
  SettingsIcon,
  ShareIcon,
  UnlockIcon,
} from "@/components/ui/icons";
import { useOptionalToast } from "@/components/ui/toast";
import { useI18n } from "@/lib/i18n";
import {
  buildLinkPreviewSharePayload,
  shareOrCopy,
  shareToastKey,
} from "@/lib/share";

/**
 * Landing / resolver. Preserves the existing auth + instance redirect:
 * setup → unlocked → locked → signedOut. While the session resolves (or if a
 * client cannot be redirected) it renders the mobile YORD landing with a
 * state-aware primary action and direct links to the app and installers.
 */
export default function HomePage() {
  const { status } = useAuth();
  const { instance, status: instanceStatus } = useInstance();
  const { t } = useI18n();
  const toast = useOptionalToast();
  const router = useRouter();

  useEffect(() => {
    if (instanceStatus === "loading") return;
    if (instance?.setup_complete === false) {
      router.replace("/setup");
    } else if (status === "unlocked") router.replace("/app");
    else if (status === "locked") router.replace("/unlock");
    else if (status === "signedOut") router.replace("/login");
  }, [instance, instanceStatus, status, router]);

  const setupRequired = instance?.setup_complete === false;
  const loading = instanceStatus === "loading" || status === "loading";

  const primary = setupRequired
    ? {
        href: "/setup",
        label: t("auth.setupTitle"),
        icon: <SettingsIcon className="h-[17px] w-[17px]" />,
      }
    : status === "unlocked"
      ? {
          href: "/app",
          label: "Launch ppipac",
          icon: <PlayIcon className="h-[17px] w-[17px]" />,
        }
      : status === "locked"
        ? {
            href: "/unlock",
            label: t("auth.unlock"),
            icon: <UnlockIcon className="h-[17px] w-[17px]" />,
          }
        : {
            href: "/login",
            label: t("auth.signIn"),
            icon: <LockIcon className="h-[17px] w-[17px]" />,
          };

  const shortcuts = [
    { href: "/app", label: "Open app" },
    { href: "/login", label: t("auth.signIn") },
    { href: "/unlock", label: t("auth.unlock") },
  ].filter((item) => item.href !== primary.href);

  const statusLabel = loading
    ? t("auth.checkingServer")
    : setupRequired
      ? "This server needs an owner. Opening setup…"
      : status === "unlocked"
        ? "Opening the workspace…"
        : status === "locked"
          ? "The vault is locked. Taking you to unlock…"
          : "Taking you to sign in…";

  async function shareApp() {
    const url =
      typeof window !== "undefined" ? window.location.href : "";
    const result = await shareOrCopy(
      buildLinkPreviewSharePayload({
        url,
        title: "ppipac",
        description: t("common.appTagline"),
      }),
    );
    const key = shareToastKey(result);
    if (key) {
      toast?.pushToast({
        message: t(key),
        tone: result === "copied" ? "success" : "error",
      });
    }
  }

  return (
    <LandingShell
      aside={
        <div className="mx-auto w-full max-w-sm">
          <h2 className="yord-title">Open ppipac</h2>
          <p className="mt-2 text-[15px] leading-[21.75px] text-moss">
            Sign in to this server, unlock your vault, or jump straight back to
            your conversations.
          </p>

          <div className="mt-6">
            <Link
              href={primary.href}
              className="yord-button yord-button-signal yord-button-md w-full active:scale-[0.97]"
            >
              {primary.icon}
              {primary.label}
            </Link>
            <nav
              aria-label="Server shortcuts"
              className="mt-1.5 flex flex-wrap items-center gap-x-4 text-meta"
            >
              {shortcuts.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="inline-flex min-h-11 items-center text-moss transition-colors hover:text-ink"
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          </div>

          <hr className="my-6 border-0 border-t border-rule" />

          <section aria-labelledby="landing-apps-heading">
            <h2 id="landing-apps-heading" className="yord-section">
              Get the apps
            </h2>
            <ul className="mt-3 divide-y divide-rule border-y border-rule">
              <li>
                <a
                  href="/downloads/ppipac-mobile-latest.apk"
                  className="group flex min-h-12 items-center justify-between gap-3 py-2.5 text-[15px] font-medium text-ink transition-colors hover:text-signal"
                >
                  <span>Android APK</span>
                  <DownloadIcon className="h-[18px] w-[18px] shrink-0 text-moss group-hover:text-signal" />
                </a>
              </li>
              <li>
                <a
                  href="/i"
                  className="group flex min-h-12 items-center justify-between gap-3 py-2.5 text-[15px] font-medium text-ink transition-colors hover:text-signal"
                >
                  <span>macOS &amp; Linux desktop</span>
                  <DownloadIcon className="h-[18px] w-[18px] shrink-0 text-moss group-hover:text-signal" />
                </a>
              </li>
              <li>
                <a
                  href="/i.ps1"
                  className="group flex min-h-12 items-center justify-between gap-3 py-2.5 text-[15px] font-medium text-ink transition-colors hover:text-signal"
                >
                  <span>Windows desktop</span>
                  <DownloadIcon className="h-[18px] w-[18px] shrink-0 text-moss group-hover:text-signal" />
                </a>
              </li>
              <li>
                <a
                  href="https://github.com/clipspace/ppipac/releases"
                  target="_blank"
                  rel="noreferrer"
                  className="group flex min-h-12 items-center justify-between gap-3 py-2.5 text-[15px] font-medium text-ink transition-colors hover:text-signal"
                >
                  <span>All releases</span>
                  <ExternalIcon className="h-[18px] w-[18px] shrink-0 text-moss group-hover:text-signal" />
                </a>
              </li>
            </ul>
            <p className="mt-3 text-micro leading-[1.4] text-moss">
              Installers and updates are served by this ppipac server.
            </p>
          </section>

          <div className="mt-8 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-rule pt-5">
            <LanguageSwitcher />
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <button
                type="button"
                onClick={() => void shareApp()}
                aria-label={t("share.link")}
                title={t("share.link")}
                className="inline-flex min-h-11 items-center gap-1.5 text-meta text-moss transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-paper)]"
              >
                <ShareIcon className="h-4 w-4 shrink-0" />
                {t("common.share")}
              </button>
              <LegalLinks />
            </div>
          </div>
        </div>
      }
    >
      <div className="w-full max-w-[340px] sm:max-w-md">
        <LandingAccentMark />
        <h1 className="mt-2.5 max-w-[290px] font-display text-[21px] leading-[31px] font-bold tracking-[-0.01em] text-ink sm:max-w-[420px] sm:text-title sm:leading-[1.15]">
          {t("common.appTagline")}
        </h1>
        <p className="mt-3 max-w-[330px] text-[15px] leading-[21.75px] text-moss">
          A calm, self-hosted home for every conversation. Your messages stay on
          your server; nothing is sent to a cloud account.
        </p>
        <ul className="mt-5 space-y-1 text-meta leading-[1.4] text-moss">
          <li>{t("common.noCloudAccount")}</li>
          <li>{t("common.noTelemetry")}</li>
          <li>{t("common.yourServer")}</li>
        </ul>
        <p
          role="status"
          aria-live="polite"
          aria-busy={loading}
          className="mt-8 flex items-center gap-2.5 text-meta leading-[1.4] text-moss"
        >
          <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-signal opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-signal" />
          </span>
          {statusLabel}
        </p>
      </div>
    </LandingShell>
  );
}
