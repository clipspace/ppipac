/**
 * Case- and diacritic-insensitive search folding shared by inbox, contact,
 * chat and message matching.
 *
 * NFD decomposition strips Latin combining marks so "Jachym Solta" matches
 * "Jáchym Šolta", and a few letters without a canonical decomposition are
 * mapped explicitly (ß -> ss, æ -> ae, ø -> o, ł -> l, đ -> d...).
 */
export function foldSearchText(value: string): string {
  if (!value) return "";
  const lowered = value
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/æ/g, "ae")
    .replace(/œ/g, "oe")
    .replace(/ø/g, "o")
    .replace(/[đð]/g, "d")
    .replace(/ł/g, "l")
    .replace(/ı/g, "i")
    .replace(/þ/g, "th");
  const decomposed =
    typeof lowered.normalize === "function"
      ? lowered.normalize("NFD")
      : lowered;
  return decomposed.replace(/[\u0300-\u036f]/g, "");
}
