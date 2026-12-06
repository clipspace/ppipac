// Co-created by ai DeepSeek V4.1 Flash 1017
import Link from "next/link";

import { LEGAL_DOCS } from "@/lib/legal-docs";

export function LegalLinks({ className = "" }: { className?: string }) {
  return (
    <nav
      aria-label="Legal and source"
      className={`flex flex-wrap items-baseline gap-x-3 gap-y-1.5 text-2xs text-moss ${className}`}
    >
      {LEGAL_DOCS.map((doc) => (
        <Link
          key={doc.slug}
          href={`/legal/${doc.slug}`}
          className="underline decoration-edge underline-offset-4 hover:text-ink hover:decoration-signal"
        >
          {doc.label}
        </Link>
      ))}
      <a
        href="https://github.com/OckoTajny/ppipac"
        target="_blank"
        rel="noreferrer"
        className="underline decoration-edge underline-offset-4 hover:text-ink hover:decoration-signal"
      >
        Source
      </a>
    </nav>
  );
}
