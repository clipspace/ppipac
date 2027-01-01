"use client";
//Co-created by ai DeepSeek V4.1 Flash 1017
//Co-created by ai DeepSeek V4.1 Flash 1214

import type { ReactNode } from "react";

import { LanguageSwitcher } from "@/components/language-switcher";
import { LegalLinks } from "@/components/legal/legal-links";
import { TranslationFeedback } from "@/components/translation-feedback";
import { useInstance } from "@/components/instance-provider";
import { useI18n } from "@/lib/i18n";

interface AuthShellProps {
  title: string;
  lede?: string;
  children: ReactNode;
  aside?: ReactNode;
  /** Native unlock passes false: wordmark only, no tagline. */
  letterhead?: boolean;
}

export function AuthShell({
  title,
  lede,
  children,
  aside,
  letterhead = true,
}: AuthShellProps) {
  const { t } = useI18n();
  const { instance } = useInstance();
  const serverUrl = instance?.public_url?.trim() || null;

  return (
    <main
      id="main"
      tabIndex={-1}
      className="min-h-dvh bg-paper font-sans text-ink focus:outline-none"
    >
      <div className="mx-auto flex min-h-dvh w-full max-w-[400px] flex-col justify-between gap-[30px] px-6 pt-[calc(22px+var(--safe-top))] pb-[calc(28px+var(--safe-bottom))] md:max-w-[28rem] md:justify-center md:gap-7 md:py-10">
        <header className="flex flex-col">
          <p className="text-[34px] leading-[36px] font-semibold tracking-[-1.5px] text-ink">
            ppipac
          </p>
          {letterhead ? (
            <p className="mt-3.5 max-w-[290px] font-display text-[21px] leading-[31px] font-bold text-ink">
              {t("common.appTagline")}
            </p>
          ) : null}
        </header>

        <section className="flex flex-col gap-5">
          <hr className="yord-divider" />
          <div className="flex flex-col gap-2">
            <h1 className="yord-title mt-1.5">{title}</h1>
            {lede ? (
              <p className="yord-body max-w-[340px] text-moss">{lede}</p>
            ) : null}
            <div className="mt-[18px] flex flex-col gap-[18px]">
              {children}
            </div>
          </div>
        </section>

        {aside ? (
          <section className="flex flex-col gap-3.5">
            <hr className="yord-divider" />
            <div className="yord-body text-moss">{aside}</div>
          </section>
        ) : null}

        <footer className="flex flex-col gap-1 pt-2.5">
          <p className="yord-micro">
            {t("common.noCloudAccount")} {t("common.noTelemetry")}{" "}
            {t("common.yourServer")}
          </p>
          <LanguageSwitcher className="w-fit max-md:min-h-11! max-md:rounded-none! max-md:border-0! max-md:bg-transparent! max-md:px-0! max-md:text-[15px] max-md:font-medium max-md:text-moss max-md:[&>span:first-child]:after:content-[':'] max-md:[&>span[aria-hidden='true']]:hidden!" />
          <div className="max-md:hidden">
            <TranslationFeedback />
          </div>
          {serverUrl ? (
            <p
              className="yord-micro truncate text-moss"
              title={serverUrl}
            >
              {serverUrl}
            </p>
          ) : null}
          <LegalLinks className="pt-0.5 [&_a]:min-h-11 [&_a]:text-micro [&_a]:leading-[15px]" />
        </footer>
      </div>
    </main>
  );
}
