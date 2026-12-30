// Co-created by ai DeepSeek V4.1 Flash 1017
import Link from "next/link";

import { LEGAL_DOCS } from "@/lib/legal-docs";

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

const LINK_CLASS = [
  "inline-flex min-h-11 items-center rounded-[var(--radius-compact)] text-meta leading-[18px] text-moss",
  "underline decoration-edge underline-offset-4 transition-colors",
  "hover:text-ink hover:decoration-signal",
  FOCUS_RING,
].join(" ");

export function LegalLinks({ className = "" }: { className?: string }) {
  return (
    <nav
      aria-label="Legal and source"
      className={`flex flex-wrap items-center gap-x-4 gap-y-0 text-meta text-moss ${className}`}
    >
      {LEGAL_DOCS.map((doc) => (
        <Link key={doc.slug} href={`/legal/${doc.slug}`} className={LINK_CLASS}>
          {doc.label}
        </Link>
      ))}
      <a
        href="https://github.com/clipspace/ppipac"
        target="_blank"
        rel="noreferrer"
        className={LINK_CLASS}
      >
        Source
      </a>
    </nav>
  );
}
