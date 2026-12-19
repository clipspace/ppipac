package dev.ppipac.spike.data

import java.util.Locale
import org.json.JSONObject

/**
 * The media slice of `@ppipac/contracts` plus the formatting helpers the RN
 * client keeps in `lib/format.ts` for attachment cards, and the playback
 * vocabulary from `lib/media.ts`.
 */

data class MediaRef(
    val id: String,
    val kind: String,
    val mimeType: String,
    val fileName: String?,
    val sizeBytes: Long,
    val width: Int?,
    val height: Int?,
    val durationMs: Long?,
    val thumbnailAvailable: Boolean,
    val viewOnce: Boolean,
)

/** One picked file on its way to `POST /api/v1/media`. */
data class UploadAsset(
    val file: java.io.File,
    val name: String,
    val type: String,
)

internal fun JSONObject.toMediaRef(): MediaRef = MediaRef(
    id = optString("id"),
    kind = optString("kind", "document"),
    mimeType = optString("mime_type", "application/octet-stream"),
    fileName = optStringOrNull("file_name"),
    sizeBytes = optLong("size_bytes", 0L),
    width = optIntOrNull("width"),
    height = optIntOrNull("height"),
    durationMs = if (has("duration_ms") && !isNull("duration_ms")) optLong("duration_ms") else null,
    thumbnailAvailable = optBoolean("thumbnail_available", false),
    viewOnce = optBoolean("view_once", false),
)

private fun JSONObject.optIntOrNull(name: String): Int? =
    if (!has(name) || isNull(name)) null else optInt(name)

/** `mediaKindLabel()` from `lib/format.ts`. */
fun mediaKindLabel(kind: String): String = when (kind) {
    "image" -> "Photo"
    "video" -> "Video"
    "audio" -> "Audio"
    "document" -> "Document"
    "sticker" -> "Sticker"
    else -> "Media"
}

/** `formatBytes()` from `lib/format.ts`; a negative size has nothing to say. */
fun formatBytes(bytes: Long): String {
    if (bytes < 0) return ""
    if (bytes < 1024) return "${bytes} B"
    val units = listOf("KB", "MB", "GB")
    var value = bytes / 1024.0
    var index = 0
    while (value >= 1024 && index < units.lastIndex) {
        value /= 1024.0
        index += 1
    }
    val text = if (value >= 10) {
        String.format(Locale.US, "%.0f", value)
    } else {
        String.format(Locale.US, "%.1f", value)
    }
    return "$text ${units[index]}"
}

/** `formatDuration()` from `lib/format.ts`: `0:07`, `1:02:03`. */
fun formatDuration(ms: Long?): String {
    if (ms == null || ms < 0L) return ""
    val total = Math.round(ms / 1000.0).toInt()
    val hours = total / 3600
    val minutes = (total % 3600) / 60
    val seconds = total % 60
    val pad = { value: Int -> if (value < 10) "0$value" else value.toString() }
    return if (hours > 0) "$hours:${pad(minutes)}:${pad(seconds)}" else "$minutes:${pad(seconds)}"
}

/**
 * Where a downloaded clip ended up: `PlaybackTarget` from `lib/media.ts`
 * without the web's `browser`, which Android has no equivalent for.
 */
enum class PlaybackTarget { Player, Sheet }

/**
 * The line over a fetching clip (`media-view.tsx`): the fraction once bytes are
 * counted, a plain "Loading video" before the first one arrives.
 */
fun videoLoadingLabel(progress: Float): String {
    val percent = Math.round(progress * 100)
    return if (progress > 0f) "Loading video · $percent%" else "Loading video"
}

/** `kindForMime()` from `lib/media.ts`. The server sniffs images anyway. */
fun kindForMime(mime: String): String {
    val type = mime.lowercase(Locale.US)
    return when {
        type.startsWith("image/") -> "image"
        type.startsWith("video/") -> "video"
        type.startsWith("audio/") -> "audio"
        else -> "document"
    }
}

/** `extensionFor()` from `lib/media.ts`, used to name a download. */
internal fun extensionFor(mime: String): String {
    val type = mime.lowercase(Locale.US)
    return when {
        "jpeg" in type -> "jpg"
        "png" in type -> "png"
        "webp" in type -> "webp"
        "gif" in type -> "gif"
        "mp4" in type -> "mp4"
        "mp3" in type -> "mp3"
        "pdf" in type -> "pdf"
        else -> "bin"
    }
}

/**
 * The name a downloaded file lands under: the server's own name when it has
 * one, otherwise the media id and an extension. Path separators and anything
 * outside `[A-Za-z0-9._-]` become `_`, and the tail is what survives, exactly
 * like `downloadMedia()` in `lib/media.ts`.
 */
fun downloadFileName(media: MediaRef): String {
    val raw = media.fileName ?: "${media.id}.${extensionFor(media.mimeType)}"
    return raw.replace(Regex("[^a-zA-Z0-9._-]"), "_").takeLast(80)
}

/**
 * The key `downloadMedia()` in `lib/media.ts` dedupes in-flight downloads on:
 * cache target plus the two view-once query flags, so a normal fetch and an
 * `open=1` fetch never share bytes.
 */
internal fun mediaDownloadKey(
    target: java.io.File,
    reveal: Boolean,
    open: Boolean,
): String = "${target.path}|${if (open) "open" else ""}|${if (reveal) "reveal" else ""}"

/** `deleteAsync(idempotent: true)`: a missing file is already clean. */
internal fun deleteIfPresent(file: java.io.File): Boolean =
    !file.exists() || file.delete()

/**
 * In-flight download gate from `downloadMedia()` in `lib/media.ts`: callers
 * asking for the same cache target join one task and all receive its progress;
 * a failed cleanup remembers a tainted target so the next attempt deletes it
 * instead of trusting a partial file as a cache hit.
 */
internal class MediaDownloadGate {
    private class Pending {
        val listeners = LinkedHashSet<(Float) -> Unit>()
        val result = kotlinx.coroutines.CompletableDeferred<java.io.File>()
        @Volatile
        var progress: Float = 0f
    }

    private val lock = Any()
    private val pending = HashMap<String, Pending>()
    private val tainted = HashSet<String>()

    fun isTainted(target: java.io.File): Boolean =
        synchronized(lock) { target.path in tainted }

    fun markTainted(target: java.io.File) {
        synchronized(lock) { tainted.add(target.path) }
    }

    fun clearTainted(target: java.io.File) {
        synchronized(lock) { tainted.remove(target.path) }
    }

    suspend fun join(
        key: String,
        target: java.io.File,
        onProgress: (Float) -> Unit,
        task: suspend ((Float) -> Unit) -> java.io.File,
    ): java.io.File {
        var created = false
        val entry = synchronized(lock) {
            pending[key] ?: Pending().also {
                pending[key] = it
                created = true
            }
        }
        if (created) {
            synchronized(lock) { entry.listeners.add(onProgress) }
            try {
                val file = task { fraction ->
                    val listeners: List<(Float) -> Unit>
                    synchronized(lock) {
                        entry.progress = fraction
                        listeners = entry.listeners.toList()
                    }
                    listeners.forEach { it(fraction) }
                }
                entry.result.complete(file)
                return file
            } catch (cause: Throwable) {
                entry.result.completeExceptionally(cause)
                throw cause
            } finally {
                synchronized(lock) {
                    if (pending[key] === entry) pending.remove(key)
                    entry.listeners.clear()
                }
            }
        }
        val startingProgress: Float
        synchronized(lock) {
            entry.listeners.add(onProgress)
            startingProgress = entry.progress
        }
        onProgress(startingProgress)
        try {
            return entry.result.await()
        } finally {
            synchronized(lock) { entry.listeners.remove(onProgress) }
        }
    }
}

/** One `POST /chats/:id/messages` body, mirroring `BetaMessageCreate`. */
data class MessageBody(
    val text: String?,
    val media: MediaRef?,
    val viewOnce: Boolean = false,
)

/**
 * `buildBodies()` from `components/composer.tsx`: the server takes one media id
 * per message, so a batch of photos becomes a short run of messages, the caption
 * and reply belonging to the first. The view-once checkbox applies only to the
 * first staged item, and only to kinds WhatsApp can send as view-once (photo,
 * video or audio). No body when there is nothing to send.
 */
fun messageBodies(
    text: String,
    staged: List<MediaRef>,
    viewOnce: Boolean = false,
    viewOnceAllowed: Boolean = false,
): List<MessageBody> {
    val trimmed = text.trim()
    val firstKind = staged.firstOrNull()?.kind
    val markViewOnce = viewOnce &&
        viewOnceAllowed &&
        (firstKind == "image" || firstKind == "video" || firstKind == "audio")
    if (staged.isEmpty()) {
        return if (trimmed.isEmpty()) emptyList() else listOf(MessageBody(trimmed, null))
    }
    return staged.mapIndexed { index, media ->
        MessageBody(
            text = if (index == 0) trimmed.ifEmpty { null } else null,
            media = media,
            viewOnce = index == 0 && markViewOnce,
        )
    }
}

/** `media-view.tsx`: a 410/already-viewed answer flips the bubble and says so. */
fun isAlreadyViewedError(message: String?): Boolean =
    message != null &&
        Regex("already been opened|already viewed", RegexOption.IGNORE_CASE).containsMatchIn(message)
