// Co-created by ai DeepSeek V4.1 Flash 1017
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { LegalMarkdown } from "@/components/legal/markdown";
import { LegalLinks } from "@/components/legal/legal-links";
import { getLegalDoc, LEGAL_DOCS } from "@/lib/legal-docs";
import { readLegalDoc } from "@/lib/legal";

export const dynamicParams = false;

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
    <main id="main" tabIndex={-1} className="m3-page mx-auto w-full max-w-3xl px-5 py-8 sm:px-8 sm:py-12">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Link
          href="/legal"
          className="m3-state rounded-full px-1 text-label-large text-primary underline underline-offset-4"
        >
          ← All documents
        </Link>
        <p className="text-label-small text-on-surface-variant">{doc.file}</p>
      </div>

      <div className="mt-5 rounded-md bg-tertiary-container px-4 py-3 text-body-medium text-on-tertiary-container">
        <p>
          <span className="font-medium text-on-tertiary-container">Template, not legal advice.</span>{" "}
          The operator of this instance must replace the placeholders, delete
          what does not apply, and verify that the text matches the deployment.
          ppipac is not certified for HIPAA, medical, financial, or any other
          regulated data, and this page is not a compliance certification.
        </p>
      </div>

      <article className="mt-8">
        <LegalMarkdown source={source} />
      </article>

      <div className="mt-10 border-t border-outline-variant pt-5">
        <LegalLinks />
      </div>
    </main>
  );
}
