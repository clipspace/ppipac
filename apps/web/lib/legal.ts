// Co-created by ai DeepSeek V4.1 Flash 1017
import { readFile } from "node:fs/promises";
import path from "node:path";

import type { LegalDoc } from "@/lib/legal-docs";

export type { LegalDoc } from "@/lib/legal-docs";
export { getLegalDoc, LEGAL_DOCS } from "@/lib/legal-docs";

/**
 * Read a legal document from docs/legal regardless of the build workspace.
 *
 * The legal routes are statically generated at build time. The path is
 * deliberately not part of the client bundle: only the server page imports
 * this module.
 */
export async function readLegalDoc(doc: LegalDoc): Promise<string> {
  const roots = [
    process.cwd(),
    path.resolve(/* turbopackIgnore: true */ process.cwd(), ".."),
    path.resolve(/* turbopackIgnore: true */ process.cwd(), "../.."),
  ];
  const candidates = roots.map((root) =>
    path.join(/* turbopackIgnore: true */ root, "docs", "legal", doc.file),
  );

  for (const candidate of candidates) {
    try {
      return await readFile(/* turbopackIgnore: true */ candidate, "utf8");
    } catch {
      // Try the next workspace root. The last error is reported below.
    }
  }

  throw new Error(
    `Could not read ${doc.file}. Tried:\n${candidates.join("\n")}\n` +
      "The legal pages require docs/legal to be present at build time.",
  );
}
