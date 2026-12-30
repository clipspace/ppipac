// Co-created by ai DeepSeek V4.1 Flash 1017
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { DrivePrivacySection } from "@/components/drive-privacy";
import { LegalMarkdown } from "@/components/legal/markdown";
import { LegalLinks } from "@/components/legal/legal-links";
import { ChevronLeftIcon } from "@/components/ui/icons";
import { getLegalDoc, LEGAL_DOCS } from "@/lib/legal-docs";
import { readLegalDoc } from "@/lib/legal";

export const dynamicParams = false;

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

export function generateStaticParams() {
  return LEGAL_DOCS.map((doc) => ({ slug: doc.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const doc = getLegalDoc(slug);
  if (!doc) return {};
  return {
    title: doc.title,
    description: doc.description,
  };
}

export default async function LegalDocumentPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const doc = getLegalDoc(slug);
  if (!doc) notFound();

  const source = await readLegalDoc(doc);

  return (
    <main
      id="main"
      tabIndex={-1}
      className="mx-auto w-full max-w-3xl px-5 pt-4 pb-[max(2.5rem,var(--safe-bottom))] sm:px-8 sm:pt-8 sm:pb-14"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <Link
          href="/legal"
          className={`-ml-1 inline-flex min-h-11 items-center gap-1 rounded-[var(--radius-control)] px-1 text-meta leading-[18px] text-moss transition-colors hover:bg-paper-sunk hover:text-ink ${FOCUS_RING}`}
        >
          <ChevronLeftIcon className="h-4 w-4 shrink-0" />
          All documents
        </Link>
        <p className="yord-micro text-moss">{doc.file}</p>
      </div>

      <div className="yord-notice yord-notice-signal mt-4 max-w-[68ch]">
        <p className="text-[13px] leading-[18.2px] text-moss">
          <span className="font-semibold text-ink">Template, not legal advice.</span>{" "}
          The operator of this instance must replace the placeholders, delete
          what does not apply, and verify that the text matches the deployment.
          ppipac is not certified for HIPAA, medical, financial, or any other
          regulated data, and this page is not a compliance certification.
        </p>
      </div>

      <article className="mt-8 min-w-0">
        <LegalMarkdown source={source} />
      </article>

      {doc.slug === "privacy" ? <DrivePrivacySection /> : null}

      <div className="mt-10 border-t border-rule pt-5">
        <LegalLinks />
      </div>
    </main>
  );
}
