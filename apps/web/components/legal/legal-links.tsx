// Co-created by ai DeepSeek V4.1 Flash 1017
import Link from "next/link";

import { LEGAL_DOCS } from "@/lib/legal-docs";

export function LegalLinks({ className = "" }: { className?: string }) {
  return (
    <nav
      aria-label="Legal and source"
      className={`flex flex-wrap items-baseline gap-x-3 gap-y-1.5 text-body-small text-on-surface-variant ${className}`}
    >
      {LEGAL_DOCS.map((doc) => (
        <Link
          key={doc.slug}
          href={`/legal/${doc.slug}`}
          className="m3-state rounded-full px-1 text-primary underline underline-offset-4"
        >
          {doc.label}
        </Link>
      ))}
      <a
        href="https://github.com/clipspace/ppipac"
        target="_blank"
        rel="noreferrer"
        className="m3-state rounded-full px-1 text-primary underline underline-offset-4"
      >
        Source
      </a>
    </nav>
  );
}
