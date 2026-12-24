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
    <main id="main" tabIndex={-1} className="grid min-h-dvh bg-paper lg:grid-cols-[minmax(0,1fr)_minmax(29rem,36rem)]">
      <section className="flex flex-col justify-between gap-12 px-6 py-8 sm:px-10 lg:px-14 lg:py-12">
        <div>
          <p className="font-display text-4xl leading-none font-semibold tracking-[-0.05em] text-ink">
            ppipac
          </p>
          <p className="mt-8 max-w-[24ch] font-serif text-[1.375rem] leading-[1.45] text-ink sm:text-[1.625rem]">
            {t("common.appTagline")}
          </p>
        </div>

        <div className="max-w-sm space-y-4">
          <hr className="border-rule" />
          <ul className="space-y-1.5 text-sm text-moss">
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

      <section className="flex flex-col justify-center border-t border-rule bg-paper-raised px-6 py-10 sm:px-10 lg:border-t-0 lg:border-l lg:px-12">
        <div className="mx-auto w-full max-w-sm">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
          {lede ? (
            <p className="mt-2 text-sm leading-6 text-moss">{lede}</p>
          ) : null}
          <div className="mt-8">{children}</div>
          {aside ? (
            <div className="mt-8 border-t border-rule pt-5 text-sm text-moss">
              {aside}
            </div>
          ) : null}
        </div>
      </section>
    </main>
  );
}
