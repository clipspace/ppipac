// Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * Legal document metadata. This module is safe to import from client
 * components: it has no Node.js filesystem imports. The markdown bodies are
 * read by `lib/legal.ts` on the server at build time.
 */

export interface LegalDoc {
  slug: string;
  file: string;
  title: string;
  description: string;
  /** Short label used by the navigation. */
  label: string;
}

export const LEGAL_DOCS: readonly LegalDoc[] = [
  {
    slug: "privacy",
    file: "PRIVACY.md",
    title: "Privacy policy",
    label: "Privacy",
    description:
      "What a self-hosted ppipac instance processes, where the data lives, and what encryption at rest does and does not protect.",
  },
  {
    slug: "terms",
    file: "TERMS.md",
    title: "Terms of use",
    label: "Terms",
    description:
      "The template terms for a self-hosted ppipac instance: acceptable use, operator responsibility, beta status, and liability.",
  },
  {
    slug: "third-party",
    file: "THIRD-PARTY.md",
    title: "Third-party licences",
    label: "Third-party",
    description:
      "Runtime dependencies and their licences, generated from the repository lockfiles.",
  },
  {
    slug: "storage",
    file: "STORAGE.md",
    title: "Cookies and local storage",
    label: "Storage",
    description:
      "What the web, mobile, and desktop clients keep on your device, and why it is strictly necessary.",
  },
  {
    slug: "fsl",
    file: "FSL.md",
    title: "FSL-1.1 and self-hosting",
    label: "FSL",
    description:
      "What the Functional Source License allows, the WhatsApp bridge's AGPL-3.0 exception, and what happens when you modify or self-host ppipac.",
  },
] as const;

export function getLegalDoc(slug: string): LegalDoc | undefined {
  return LEGAL_DOCS.find((doc) => doc.slug === slug);
}
