package dev.ppipac.spike.data

import java.text.Normalizer
import java.util.Locale

/**
 * Case- and diacritic-insensitive search folding shared by inbox, contact,
 * chat and message matching, from `apps/mobile/lib/search-fold.ts`.
 *
 * NFD decomposition strips Latin combining marks so "Jachym Solta" matches
 * "Jáchym Šolta", and a few letters without a canonical decomposition are
 * mapped explicitly (ß -> ss, æ -> ae, ø -> o, ł -> l, đ -> d...).
 */
fun foldSearchText(value: String): String {
    if (value.isEmpty()) return ""
    var lowered = value.lowercase(Locale.ROOT)
    lowered = lowered
        .replace("ß", "ss")
        .replace("æ", "ae")
        .replace("œ", "oe")
        .replace("ø", "o")
        .replace(Regex("[đð]"), "d")
        .replace("ł", "l")
        .replace("ı", "i")
        .replace("þ", "th")
    val decomposed = Normalizer.normalize(lowered, Normalizer.Form.NFD)
    return decomposed.replace(Regex("[\\u0300-\\u036f]"), "")
}
