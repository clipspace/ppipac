"use client";
//Co-created by ai DeepSeek V4.1 Flash 1017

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
}

export function AuthShell({ title, lede, children, aside }: AuthShellProps) {
  const { t } = useI18n();
  const { instance } = useInstance();
  const serverUrl = instance?.public_url?.trim() || null;

  return (
    <main
      id="main"
      tabIndex={-1}
      className="min-h-dvh bg-paper font-sans text-ink"
    >
      <div className="mx-auto flex min-h-dvh w-full max-w-[28rem] flex-col justify-between gap-[30px] px-6 pt-[calc(22px+var(--safe-top))] pb-[calc(28px+var(--safe-bottom))] sm:justify-center sm:gap-7 sm:py-10">
        <header className="flex flex-col">
          <p className="text-[34px] leading-9 font-semibold tracking-[-1.5px] text-ink">
            ppipac
          </p>
          <p className="mt-3.5 max-w-[290px] font-display text-[21px] leading-[31px] font-bold text-ink">
            {t("common.appTagline")}
          </p>
        </header>

        <section className="flex flex-col gap-5">
          <hr className="yord-divider sm:hidden" />
          <div className="flex flex-col gap-3 sm:rounded-card sm:border sm:border-rule sm:bg-paper-raised sm:p-6">
            <div className="flex flex-col gap-2">
              <h1 className="yord-title">{title}</h1>
              {lede ? (
                <p className="yord-body max-w-[340px] text-moss">{lede}</p>
              ) : null}
            </div>
            <div className="flex flex-col gap-[18px]">{children}</div>
          </div>
        </section>

        {aside ? (
          <section className="flex flex-col gap-3.5">
            <hr className="yord-divider" />
            <div className="yord-body text-moss">{aside}</div>
          </section>
        ) : null}

        <footer className="flex flex-col gap-1 pt-2.5">
          <p className="yord-micro text-moss">
            {t("common.noCloudAccount")} {t("common.noTelemetry")}{" "}
            {t("common.yourServer")}
          </p>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 pt-1">
            <LanguageSwitcher className="[&>span]:text-[13px] [&_select]:min-h-11 [&_select]:rounded-card [&_select]:border-edge [&_select]:bg-paper-raised [&_select]:px-3 [&_select]:text-[13px] [&_select]:text-ink" />
            <div className="[&>button]:min-h-11 [&>button]:text-[13px]">
              <TranslationFeedback />
            </div>
          </div>
          <LegalLinks className="pt-1 [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center [&_a]:text-[13px]" />
          {serverUrl ? (
            <p className="yord-micro truncate text-moss" title={serverUrl}>
              {serverUrl}
            </p>
          ) : null}
        </footer>
      </div>
    </main>
  );
}
