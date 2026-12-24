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
    <div className="m3-page flex min-h-dvh flex-col bg-surface">
      <header className="border-b border-outline-variant">
        <div className="mx-auto flex w-full max-w-3xl flex-wrap items-baseline justify-between gap-3 px-5 py-4 sm:px-8">
          <Link
            href="/"
            className="text-title-large text-on-surface"
          >
            ppipac
          </Link>
          <nav aria-label="Legal pages" className="flex items-baseline gap-4 text-label-large text-on-surface-variant">
            <Link
              href="/legal"
              className="m3-state rounded-full px-1 text-primary underline underline-offset-4"
            >
              All documents
            </Link>
            <Link
              href="/app/settings"
              className="m3-state rounded-full px-1 text-primary underline underline-offset-4"
            >
              Settings
            </Link>
          </nav>
        </div>
      </header>

      <div className="flex-1">{children}</div>

      <footer className="border-t border-outline-variant">
        <div className="mx-auto w-full max-w-3xl space-y-2 px-5 py-6 sm:px-8">
          <LegalLinks />
          <p className="text-label-small text-on-surface-variant">
            These documents are templates for the operator of this instance,
            not legal advice and not a compliance certification. The operator
            must adapt them and fill in every placeholder before publishing.
          </p>
        </div>
      </footer>
    </div>
  );
}
