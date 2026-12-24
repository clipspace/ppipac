"use client";
//Co-created by ai DeepSeek V4.1 Flash 1017

import type { ReactNode } from "react";

import { LanguageSwitcher } from "@/components/language-switcher";
import { LegalLinks } from "@/components/legal/legal-links";
import { TranslationFeedback } from "@/components/translation-feedback";
import { useI18n } from "@/lib/i18n";

interface AuthShellProps {
  title: string;
  lede?: string;
  children: ReactNode;
  aside?: ReactNode;
}

export function AuthShell({ title, lede, children, aside }: AuthShellProps) {
  const { t } = useI18n();

  return (
    <main id="main" tabIndex={-1} className="m3-page grid min-h-dvh bg-surface lg:grid-cols-[minmax(0,1fr)_minmax(29rem,36rem)]">
      <section className="flex flex-col justify-between gap-12 px-6 py-8 sm:px-10 lg:px-14 lg:py-12">
        <div>
          <p className="text-headline-medium text-on-surface">
            ppipac
          </p>
          <p className="mt-8 max-w-[24ch] text-headline-small text-on-surface sm:text-display-small">
            {t("common.appTagline")}
          </p>
        </div>

        <div className="max-w-sm space-y-4">
          <hr className="border-outline-variant" />
          <ul className="space-y-1.5 text-body-medium text-on-surface-variant">
            <li>{t("common.noCloudAccount")}</li>
            <li>{t("common.noTelemetry")}</li>
            <li>{t("common.yourServer")}</li>
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-1">
            <LanguageSwitcher />
            <TranslationFeedback />
          </div>
          <LegalLinks className="pt-1" />
        </div>
      </section>

      <section className="flex flex-col justify-center border-t border-outline-variant bg-surface-container-low px-6 py-10 sm:px-10 lg:border-t-0 lg:border-l lg:px-12">
        <div className="mx-auto w-full max-w-sm">
          <h1 className="text-headline-medium text-on-surface">{title}</h1>
          {lede ? (
            <p className="mt-2 text-body-medium text-on-surface-variant">{lede}</p>
          ) : null}
          <div className="mt-8">{children}</div>
          {aside ? (
            <div className="mt-8 border-t border-outline-variant pt-5 text-body-medium text-on-surface-variant">
              {aside}
            </div>
          ) : null}
        </div>
      </section>
    </main>
  );
}
