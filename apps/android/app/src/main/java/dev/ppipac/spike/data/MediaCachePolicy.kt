package dev.ppipac.spike.data

import java.io.File
import kotlin.math.max

/**
 * Pure policy for pruning the app's media cache folders, ported from
 * `apps/mobile/lib/media-cache.ts` and `lib/media-cache-gc.ts`.
 *
 * Shared downloads in `ppipac-media/` are dropped after seven days or when
 * over the byte/file caps; abandoned one-shot view-once files in
 * `ppipac-once/` are dropped much sooner.
 */

const val MEDIA_CACHE_MAX_AGE_MS = 7L * 24L * 60L * 60L * 1000L
const val MEDIA_CACHE_MAX_BYTES = 256L * 1024L * 1024L
const val MEDIA_CACHE_MAX_FILES = 400
const val ONE_SHOT_CACHE_MAX_AGE_MS = 60L * 60L * 1000L
const val ONE_SHOT_CACHE_MAX_BYTES = 32L * 1024L * 1024L
const val ONE_SHOT_CACHE_MAX_FILES = 20

data class MediaCacheEntry(
    val uri: String,
    /** Modification time; expo-file-system legacy reports seconds. */
    val modificationTime: Double? = null,
    val sizeBytes: Long? = null,
)

/**
 * Normalize expo-file-system's seconds-since-epoch mtime to milliseconds.
 * Values that are already milliseconds pass through; missing/non-finite/
 * non-positive values become 0 so they sort as oldest but are not age-deleted
 * without a real timestamp.
 */
fun normalizeCacheMtimeMs(value: Double?): Long {
    if (value == null || !value.isFinite() || value <= 0.0) return 0L
    return if (value < 1_000_000_000_000.0) (value * 1000.0).toLong() else value.toLong()
}

fun normalizeCacheMtimeMs(value: Long?): Long =
    normalizeCacheMtimeMs(value?.toDouble())

/** Return the URIs to delete, oldest first, from a snapshot of cache files. */
fun selectMediaCacheDeletions(
    entries: List<MediaCacheEntry>,
    now: Long = System.currentTimeMillis(),
    maxAgeMs: Long = MEDIA_CACHE_MAX_AGE_MS,
    maxBytes: Long = MEDIA_CACHE_MAX_BYTES,
    maxFiles: Int = MEDIA_CACHE_MAX_FILES,
): List<String> {
    data class Normalized(val uri: String, val mtime: Long, val size: Long)

    val normalized = entries.map { entry ->
        val mtime = normalizeCacheMtimeMs(entry.modificationTime)
        val rawSize = entry.sizeBytes
        val size = if (rawSize != null && rawSize > 0L) rawSize else 0L
        Normalized(entry.uri, mtime, size)
    }

    val deleted = LinkedHashSet<String>()
    val remaining = ArrayList<Normalized>()
    for (entry in normalized) {
        if (entry.mtime > 0L && now - entry.mtime > maxAgeMs) {
            deleted.add(entry.uri)
        } else {
            remaining.add(entry)
        }
    }

    val sorted = remaining.sortedBy { it.mtime }
    var totalBytes = sorted.sumOf { it.size }
    var count = sorted.size
    for (entry in sorted) {
        if (totalBytes <= maxBytes && count <= maxFiles) break
        deleted.add(entry.uri)
        totalBytes -= entry.size
        count -= 1
    }
    return deleted.toList()
}

/** Prune one cache folder; every failure is ignored because it is an optimization. */
private fun pruneDirectory(
    dir: File,
    now: Long,
    maxAgeMs: Long? = null,
    maxBytes: Long = MEDIA_CACHE_MAX_BYTES,
    maxFiles: Int = MEDIA_CACHE_MAX_FILES,
): Int {
    val files = dir.listFiles() ?: return 0
    val entries = ArrayList<MediaCacheEntry>()
    val byUri = HashMap<String, File>()
    for (file in files) {
        if (!file.isFile) continue
        val uri = file.absolutePath
        entries.add(
            MediaCacheEntry(
                uri = uri,
                modificationTime = file.lastModified().toDouble(),
                sizeBytes = file.length(),
            ),
        )
        byUri[uri] = file
    }
    val deletions = selectMediaCacheDeletions(
        entries = entries,
        now = now,
        maxAgeMs = maxAgeMs ?: MEDIA_CACHE_MAX_AGE_MS,
        maxBytes = maxBytes,
        maxFiles = maxFiles,
    )
    var removed = 0
    for (uri in deletions) {
        val file = byUri[uri] ?: continue
        try {
            if (file.delete()) removed += 1
        } catch (_: Exception) {
            // Best effort; the next launch retries.
        }
    }
    return removed
}

/** Prune old shared media and leftover one-shot temp files. */
fun pruneMediaCacheOnce(
    cacheRoot: File,
    now: Long = System.currentTimeMillis(),
): Int {
    val media = pruneDirectory(
        dir = File(cacheRoot, MEDIA_CACHE_DIR),
        now = now,
    )
    val once = pruneDirectory(
        dir = File(cacheRoot, ONE_SHOT_CACHE_DIR),
        now = now,
        maxAgeMs = ONE_SHOT_CACHE_MAX_AGE_MS,
        maxBytes = ONE_SHOT_CACHE_MAX_BYTES,
        maxFiles = ONE_SHOT_CACHE_MAX_FILES,
    )
    return media + once
}

/* ------------------------------------------------------- upload prep rules */

/**
 * Whether this chat's upload target needs JPEG image bytes. Only Instagram's
 * private user-session API rejects non-JPEG photos, and its capabilities
 * advertise `media_captions: false`; the capability matrix is row 43.
 */
fun requiresJpegImageUpload(source: String?, mediaCaptions: Boolean?): Boolean =
    source == "instagram" && mediaCaptions == false

/** Largest edge kept when converting a photo for upload; preserves detail. */
const val MAX_UPLOAD_IMAGE_DIMENSION = 4096

/** High-quality JPEG output; Instagram requires JPEG bytes for photos. */
const val JPEG_UPLOAD_QUALITY = 0.9

/** Keep a file's stem and give it the `.jpg` extension (`jpegFileName`). */
fun jpegFileName(name: String?): String {
    val trimmed = (name ?: "").trim()
    if (trimmed.isEmpty()) return "photo.jpg"
    val slash = max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
    val base = trimmed.substring(slash + 1)
    val dot = base.lastIndexOf('.')
    val stem = if (dot > 0) base.substring(0, dot) else base
    return "${stem.ifEmpty { "photo" }}.jpg"
}
