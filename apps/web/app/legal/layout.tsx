// Co-created by ai DeepSeek V4.1 Flash 1017
import type { Metadata } from "next";
import Link from "next/link";

import { LegalLinks } from "@/components/legal/legal-links";

export const metadata: Metadata = {
  title: "Legal",
  description:
    "Privacy, terms, storage, licensing, and third-party notices for this self-hosted ppipac instance.",
};

export default function LegalLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="flex min-h-dvh flex-col bg-paper">
      <header className="border-b border-rule">
        <div className="mx-auto flex w-full max-w-3xl flex-wrap items-baseline justify-between gap-3 px-5 py-4 sm:px-8">
          <Link
            href="/"
            className="text-lg font-semibold tracking-[-0.03em] text-ink"
          >
            ppipac
          </Link>
          <nav aria-label="Legal pages" className="flex items-baseline gap-4 text-2xs text-moss">
            <Link
              href="/legal"
              className="underline decoration-edge underline-offset-4 hover:text-ink hover:decoration-signal"
            >
              All documents
            </Link>
            <Link
              href="/app/settings"
              className="underline decoration-edge underline-offset-4 hover:text-ink hover:decoration-signal"
            >
              Settings
            </Link>
          </nav>
        </div>
      </header>

      <div className="flex-1">{children}</div>

      <footer className="border-t border-rule">
        <div className="mx-auto w-full max-w-3xl space-y-2 px-5 py-6 sm:px-8">
          <LegalLinks />
          <p className="text-2xs leading-5 text-moss">
            These documents are templates for the operator of this instance,
            not legal advice and not a compliance certification. The operator
            must adapt them and fill in every placeholder before publishing.
          </p>
        </div>
      </footer>
    </div>
  );
}
