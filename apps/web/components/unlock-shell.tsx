"use client";

import type { ReactNode } from "react";

import { LanguageSwitcher } from "@/components/language-switcher";
import { LegalLinks } from "@/components/legal/legal-links";
import { TranslationFeedback } from "@/components/translation-feedback";
import { useI18n } from "@/lib/i18n";

interface UnlockShellProps {
  title: string;
  lede?: string;
  children: ReactNode;
  aside?: ReactNode;
}

/**
 * Mobile YORD auth layout (apps/mobile/components/auth-shell.tsx) for the
 * unlock route: single letterhead column, not the old two-column split.
 */
export function UnlockShell({ title, lede, children, aside }: UnlockShellProps) {
  const { t } = useI18n();

  return (
    <main
      id="main"
      tabIndex={-1}
      className="flex min-h-dvh justify-center overflow-x-hidden bg-paper px-6 pt-[22px] pb-7 text-ink focus:outline-none"
    >
      <div className="flex w-full max-w-[400px] flex-col justify-between gap-[30px]">
        <div className="flex flex-col gap-[30px]">
          <header>
            <p className="font-sans text-[34px] font-semibold leading-[36px] tracking-[-1.5px] text-ink">
              ppipac
            </p>
            <p className="mt-4 max-w-[290px] font-display text-[21px] font-bold leading-[31px] text-ink">
              {t("common.appTagline")}
            </p>
          </header>

          <section>
            <div className="yord-divider border-t border-rule" />
            <div className="mt-6">
              <h1 className="yord-title">{title}</h1>
              {lede ? (
                <p className="yord-body mt-2 max-w-[340px] text-moss">{lede}</p>
              ) : null}
              <div className="mt-[18px] flex flex-col gap-[18px]">
                {children}
              </div>
            </div>
          </section>

          {aside ? (
            <section>
              <div className="border-t border-rule" />
              <div className="mt-4 flex flex-col gap-3">{aside}</div>
            </section>
          ) : null}
        </div>

        <footer className="flex flex-col gap-1">
          <p className="yord-micro text-moss">
            {t("common.noCloudAccount")} {t("common.noTelemetry")}{" "}
            {t("common.yourServer")}
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <LanguageSwitcher />
            <TranslationFeedback />
          </div>
          <LegalLinks className="pt-1" />
        </footer>
      </div>
    </main>
  );
}
