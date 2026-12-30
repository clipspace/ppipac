// Co-created by ai DeepSeek V4.1 Flash 1017
import type { Metadata } from "next";
import Link from "next/link";

import { LegalLinks } from "@/components/legal/legal-links";

export const metadata: Metadata = {
  title: "Legal",
  description:
    "Privacy, terms, storage, licensing, and third-party notices for this self-hosted ppipac instance.",
};

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

const HEADER_LINK_CLASS = [
  "inline-flex min-h-11 items-center rounded-[var(--radius-control)] px-2 text-meta leading-[18px] text-moss",
  "transition-colors hover:bg-paper-sunk hover:text-ink",
  FOCUS_RING,
].join(" ");

export default function LegalLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="flex min-h-dvh flex-col bg-paper font-sans text-ink">
      <header className="border-b border-rule bg-paper pt-[var(--safe-top)]">
        <div className="mx-auto flex min-h-14 w-full max-w-3xl flex-wrap items-center justify-between gap-x-3 gap-y-1 px-5 py-1 sm:px-8">
          <Link
            href="/"
            className={`inline-flex min-h-11 items-center rounded-[var(--radius-compact)] text-[22px] leading-[27px] font-semibold tracking-[-0.2px] text-signal transition-opacity hover:opacity-80 active:opacity-70 ${FOCUS_RING}`}
          >
            ppipac
          </Link>
          <nav
            aria-label="Legal pages"
            className="flex flex-wrap items-center gap-x-1 text-meta text-moss"
          >
            <Link href="/legal" className={HEADER_LINK_CLASS}>
              All documents
            </Link>
            <Link href="/app/settings" className={HEADER_LINK_CLASS}>
              Settings
            </Link>
          </nav>
        </div>
      </header>

      <div className="flex-1">{children}</div>

      <footer className="border-t border-rule">
        <div className="mx-auto w-full max-w-3xl space-y-3 px-5 py-6 pb-[max(1.5rem,var(--safe-bottom))] sm:px-8">
          <LegalLinks />
          <p className="yord-micro max-w-[65ch] leading-[1.5] text-moss">
            These documents are templates for the operator of this instance,
            not legal advice and not a compliance certification. The operator
            must adapt them and fill in every placeholder before publishing.
          </p>
        </div>
      </footer>
    </div>
  );
}
