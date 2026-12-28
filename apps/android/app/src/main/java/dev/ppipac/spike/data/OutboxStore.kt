package dev.ppipac.spike.data

import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Persistent, user-scoped outbox store, ported from
 * `apps/mobile/lib/outbox-store.ts`.
 *
 * Entries live in one string per account (`ppipac.outbox.v1:<userId>`) and
 * each entry's media bytes are copied into the outbox directory under
 * `<entryId>/<fileName>` before the composer clears its draft. Every mutation
 * is serialized through one write mutex so an in-flight persist can never
 * resurrect a queue that was just cleared. Persistence retries transient write
 * failures and exposes the last error instead of swallowing it.
 *
 * Pure module: the kv store, filesystem and clock are injected, so local JVM
 * tests run it without Android native modules.
 */

const val OUTBOX_KEY_PREFIX = "ppipac.outbox.v1:"
const val OUTBOX_STORAGE_VERSION = 1

fun outboxStorageKey(userId: String): String = "$OUTBOX_KEY_PREFIX$userId"

interface OutboxKv {
    suspend fun getItem(key: String): String?
    suspend fun setItem(key: String, value: String)
    suspend fun removeItem(key: String)
    suspend fun getAllKeys(): List<String> = emptyList()
}

interface OutboxFs {
    suspend fun ensureDir(path: String)
    suspend fun copy(from: String, to: String)
    suspend fun exists(uri: String): Boolean
    suspend fun remove(uri: String)
    suspend fun size(uri: String): Long? = null
    suspend fun list(uri: String): List<String>? = null
}

class OutboxStoreError(
    val code: String,
    message: String,
) : Exception(message)

class OutboxStoreOptions(
    val kv: OutboxKv,
    val fs: OutboxFs,
    /** Outbox directory base ending in `/`, or null on a cache-only platform. */
    val outboxDir: String?,
    val now: () -> Long = { System.currentTimeMillis() },
    val logError: (Throwable?) -> Unit = {},
)

data class OutboxOrphanGcResult(
    var removedDirs: Int = 0,
    var removedFiles: Int = 0,
)

interface OutboxStore {
    val outboxDir: String?
    suspend fun loadUser(userId: String): List<OutboxEntry>
    fun isLoaded(userId: String): Boolean
    fun getEntries(userId: String): List<OutboxEntry>
    fun getEntry(userId: String, entryId: String): OutboxEntry?
    fun getCounts(userId: String): OutboxCounts
    fun subscribe(listener: () -> Unit): () -> Unit
    fun subscribeCount(listener: () -> Unit): () -> Unit
    suspend fun enqueueEntry(
        userId: String,
        input: OutboxEntryInput,
        mediaInputs: List<OutboxMediaInput> = emptyList(),
        options: EnqueueOptions = EnqueueOptions(),
    ): OutboxEnqueueResult
    suspend fun mutate(
        userId: String,
        transform: (List<OutboxEntry>) -> List<OutboxEntry>,
    ): List<OutboxEntry>
    suspend fun replaceEntry(userId: String, entry: OutboxEntry): List<OutboxEntry>
    suspend fun removeEntry(
        userId: String,
        entryId: String,
        deleteMedia: Boolean = true,
    ): List<OutboxEntry>
    suspend fun clearUser(userId: String)
    suspend fun clearAll()
    fun getPersistError(userId: String): Throwable?
    suspend fun retryPersist(userId: String): Boolean
    suspend fun cleanupOrphans(): OutboxOrphanGcResult
    suspend fun mediaFileExists(media: OutboxMedia): Boolean
    suspend fun deleteEntryMedia(entryId: String)
    fun knownUserIds(): List<String>
}

/* --------------------------------------------------------------- codec */

internal object OutboxCodec {

    fun encode(entries: List<OutboxEntry>): String {
        val root = linkedMapOf<String, Any?>(
            "version" to OUTBOX_STORAGE_VERSION,
            "entries" to entries.map(::entryToMap),
        )
        return write(root)
    }

    fun parseStored(raw: String?): List<OutboxEntry> {
        if (raw.isNullOrEmpty()) return emptyList()
        return try {
            val parsed = parse(raw)
            val entries = when (parsed) {
                is List<*> -> parsed
                is Map<*, *> -> parsed["entries"] as? List<*>
                else -> null
            } ?: return emptyList()
            entries.mapNotNull { row ->
                val map = row as? Map<*, *> ?: return@mapNotNull null
                mapToEntry(map)
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun entryToMap(entry: OutboxEntry): Map<String, Any?> = linkedMapOf(
        "id" to entry.id,
        "client_id" to entry.clientId,
        "user_id" to entry.userId,
        "chat_id" to entry.chatId,
        "body" to linkedMapOf<String, Any?>(
            "client_id" to entry.body.clientId,
            "text" to entry.body.text,
            "media_ids" to entry.body.mediaIds,
            "reply_to" to entry.body.replyTo,
            "view_once" to entry.body.viewOnce,
            "mentions" to entry.body.mentions,
            "mention_all" to entry.body.mentionAll,
        ).filterValues { it != null },
        "media" to entry.media.map(::mediaToMap),
        "created_at" to entry.createdAt,
        "attempts" to entry.attempts,
        "status" to entry.status.wire,
        "last_error" to entry.lastError,
        "next_attempt_at" to entry.nextAttemptAt,
        "optimistic_id" to entry.optimisticId,
    ).filterValues { it != null }

    private fun mediaToMap(media: OutboxMedia): Map<String, Any?> = linkedMapOf(
        "file_name" to media.fileName,
        "mime" to media.mime,
        "local_uri" to media.localUri,
        "kind" to media.kind,
        "view_once" to media.viewOnce.takeIf { it },
        "voice_note" to media.voiceNote.takeIf { it },
        "width" to media.width,
        "height" to media.height,
        "duration_ms" to media.durationMs,
        "uploaded_media_id" to media.uploadedMediaId,
        "media_ref" to media.mediaRef?.let(::mediaRefToMap),
        "size_bytes" to media.sizeBytes,
        "convert_images_to_jpeg" to media.convertImagesToJpeg.takeIf { it },
    ).filterValues { it != null }

    private fun mediaRefToMap(ref: MediaRef): Map<String, Any?> = linkedMapOf(
        "id" to ref.id,
        "kind" to ref.kind,
        "mime_type" to ref.mimeType,
        "file_name" to ref.fileName,
        "size_bytes" to ref.sizeBytes,
        "width" to ref.width,
        "height" to ref.height,
        "duration_ms" to ref.durationMs,
        "thumbnail_available" to ref.thumbnailAvailable,
        "view_once" to ref.viewOnce,
    ).filterValues { it != null }

    private fun mapToEntry(map: Map<*, *>): OutboxEntry? {
        val id = map["id"] as? String ?: return null
        val clientId = map["client_id"] as? String ?: return null
        val userId = map["user_id"] as? String ?: return null
        val chatId = map["chat_id"] as? String ?: return null
        val createdAt = (map["created_at"] as? Number)?.toLong() ?: return null
        val attempts = (map["attempts"] as? Number)?.toInt() ?: return null
        val statusWire = map["status"] as? String ?: return null
        val status = OutboxStatus.fromWire(statusWire) ?: return null
        val bodyMap = map["body"] as? Map<*, *> ?: return null
        val mediaList = map["media"] as? List<*> ?: return null
        val body = OutboxMessageBody(
            clientId = bodyMap["client_id"] as? String,
            text = bodyMap["text"] as? String,
            mediaIds = (bodyMap["media_ids"] as? List<*>)?.mapNotNull { it as? String },
            replyTo = bodyMap["reply_to"] as? String,
            viewOnce = bodyMap["view_once"] as? Boolean,
            mentions = (bodyMap["mentions"] as? List<*>)?.mapNotNull { it as? String },
            mentionAll = bodyMap["mention_all"] as? Boolean,
        )
        val media = mediaList.mapNotNull { row ->
            (row as? Map<*, *>)?.let(::mapToMedia)
        }
        return OutboxEntry(
            id = id,
            clientId = clientId,
            userId = userId,
            chatId = chatId,
            body = body,
            media = media,
            createdAt = createdAt,
            attempts = attempts,
            status = status,
            lastError = map["last_error"] as? String,
            nextAttemptAt = (map["next_attempt_at"] as? Number)?.toLong(),
            optimisticId = map["optimistic_id"] as? String,
        )
    }

    private fun mapToMedia(map: Map<*, *>): OutboxMedia? {
        val fileName = map["file_name"] as? String ?: ""
        val mime = map["mime"] as? String ?: "application/octet-stream"
        val localUri = map["local_uri"] as? String ?: ""
        val kind = map["kind"] as? String ?: "document"
        val uploadedId = map["uploaded_media_id"] as? String
        val mediaRef = (map["media_ref"] as? Map<*, *>)?.let(::mapToMediaRef)
        if (fileName.isEmpty() && localUri.isEmpty() && uploadedId == null && mediaRef == null) return null
        return OutboxMedia(
            fileName = fileName,
            mime = mime,
            localUri = localUri,
            kind = kind,
            viewOnce = map["view_once"] == true,
            voiceNote = map["voice_note"] == true,
            width = (map["width"] as? Number)?.toInt(),
            height = (map["height"] as? Number)?.toInt(),
            durationMs = (map["duration_ms"] as? Number)?.toLong(),
            uploadedMediaId = uploadedId,
            mediaRef = mediaRef,
            sizeBytes = (map["size_bytes"] as? Number)?.toLong(),
            convertImagesToJpeg = map["convert_images_to_jpeg"] == true,
        )
    }

    private fun mapToMediaRef(map: Map<*, *>): MediaRef? {
        val id = map["id"] as? String ?: return null
        return MediaRef(
            id = id,
            kind = map["kind"] as? String ?: "document",
            mimeType = map["mime_type"] as? String ?: "application/octet-stream",
            fileName = map["file_name"] as? String,
            sizeBytes = (map["size_bytes"] as? Number)?.toLong() ?: 0L,
            width = (map["width"] as? Number)?.toInt(),
            height = (map["height"] as? Number)?.toInt(),
            durationMs = (map["duration_ms"] as? Number)?.toLong(),
            thumbnailAvailable = map["thumbnail_available"] == true,
            viewOnce = map["view_once"] == true,
        )
    }

    /* Minimal JSON writer/reader for the document; no org.json on the JVM. */

    fun encodeValue(value: Any?): String = write(value)

    fun decodeValue(text: String): Any? = parse(text)

    private fun write(value: Any?): String = when (value) {
        null -> "null"
        is Boolean -> value.toString()
        is Int, is Long, is Double, is Float -> {
            val d = (value as Number).toDouble()
            if (d.isFinite() && d == Math.floor(d)) d.toLong().toString() else d.toString()
        }
        is String -> quote(value)
        is Map<*, *> -> value.entries.joinToString(",", "{", "}") { (key, item) ->
            quote(key.toString()) + ":" + write(item)
        }
        is List<*> -> value.joinToString(",", "[", "]") { write(it) }
        else -> quote(value.toString())
    }

    private fun quote(value: String): String = buildString(value.length + 2) {
        append('"')
        for (ch in value) {
            when (ch) {
                '"' -> append("\\\"")
                '\\' -> append("\\\\")
                '\b' -> append("\\b")
                '\u000C' -> append("\\f")
                '\n' -> append("\\n")
                '\r' -> append("\\r")
                '\t' -> append("\\t")
                else -> if (ch < ' ') {
                    append("\\u").append(ch.code.toString(16).padStart(4, '0'))
                } else {
                    append(ch)
                }
            }
        }
        append('"')
    }

    private fun parse(text: String): Any? {
        var at = 0
        fun skipSpace() {
            while (at < text.length && text[at].isWhitespace()) at += 1
        }
        fun parseString(): String? {
            if (at >= text.length || text[at] != '"') return null
            at += 1
            val out = StringBuilder()
            while (at < text.length) {
                val ch = text[at++]
                if (ch == '"') return out.toString()
                if (ch != '\\') {
                    out.append(ch)
                    continue
                }
                if (at >= text.length) return null
                when (val esc = text[at++]) {
                    '"', '\\', '/' -> out.append(esc)
                    'b' -> out.append('\b')
                    'f' -> out.append('\u000C')
                    'n' -> out.append('\n')
                    'r' -> out.append('\r')
                    't' -> out.append('\t')
                    'u' -> {
                        if (at + 4 > text.length) return null
                        val code = text.substring(at, at + 4).toIntOrNull(16) ?: return null
                        out.append(code.toChar())
                        at += 4
                    }
                    else -> return null
                }
            }
            return null
        }
        fun parseValue(): Any? {
            skipSpace()
            if (at >= text.length) throw IllegalArgumentException("eof")
            return when (val ch = text[at]) {
                '"' -> parseString() ?: throw IllegalArgumentException("string")
                '{' -> {
                    at += 1
                    val out = LinkedHashMap<String, Any?>()
                    skipSpace()
                    if (at < text.length && text[at] == '}') {
                        at += 1
                        return out
                    }
                    while (at < text.length) {
                        skipSpace()
                        val key = parseString() ?: throw IllegalArgumentException("key")
                        skipSpace()
                        if (at >= text.length || text[at] != ':') throw IllegalArgumentException("colon")
                        at += 1
                        out[key] = parseValue()
                        skipSpace()
                        if (at >= text.length) throw IllegalArgumentException("object")
                        when (text[at++]) {
                            ',' -> continue
                            '}' -> return out
                            else -> throw IllegalArgumentException("object sep")
                        }
                    }
                    throw IllegalArgumentException("object eof")
                }
                '[' -> {
                    at += 1
                    val out = ArrayList<Any?>()
                    skipSpace()
                    if (at < text.length && text[at] == ']') {
                        at += 1
                        return out
                    }
                    while (at < text.length) {
                        out.add(parseValue())
                        skipSpace()
                        if (at >= text.length) throw IllegalArgumentException("array")
                        when (text[at++]) {
                            ',' -> continue
                            ']' -> return out
                            else -> throw IllegalArgumentException("array sep")
                        }
                    }
                    throw IllegalArgumentException("array eof")
                }
                't' -> if (text.startsWith("true", at)) { at += 4; true } else throw IllegalArgumentException("literal")
                'f' -> if (text.startsWith("false", at)) { at += 5; false } else throw IllegalArgumentException("literal")
                'n' -> if (text.startsWith("null", at)) { at += 4; null } else throw IllegalArgumentException("literal")
                else -> {
                    if (ch != '-' && !ch.isDigit()) throw IllegalArgumentException("value")
                    val start = at
                    at += 1
                    while (at < text.length && (text[at].isDigit() || text[at] in ".eE+-")) at += 1
                    text.substring(start, at).toDoubleOrNull() ?: throw IllegalArgumentException("number")
                }
            }
        }
        skipSpace()
        return parseValue()
    }
}

/* --------------------------------------------------------------- helpers */

private fun safeOutboxFileName(name: String, fallback: String): String {
    val base = (name.ifEmpty { fallback }.ifEmpty { "file" })
        .replace(Regex("^.*[\\\\/]"), "")
        .replace(Regex("[^a-zA-Z0-9._-]"), "_")
        .replace(Regex("^\\.+"), "")
        .takeLast(80)
    return base.ifEmpty { fallback.ifEmpty { "file" } }
}

private fun defaultOutboxFileNameForMime(mime: String): String = when {
    mime.startsWith("image/") -> "photo.jpg"
    mime.startsWith("video/") -> "video.mp4"
    mime.startsWith("audio/") -> "audio.m4a"
    else -> "file.bin"
}

private fun resolveOutboxKind(input: OutboxMediaInput): String {
    if (input.kind == "voice") return "voice"
    input.mediaRef?.kind?.let { return it }
    return input.kind
}

private fun cloneOutboxEntry(entry: OutboxEntry): OutboxEntry = entry.copy(
    body = entry.body.copy(
        mediaIds = entry.body.mediaIds?.toList(),
        mentions = entry.body.mentions?.toList(),
    ),
    media = entry.media.map { item ->
        item.copy(mediaRef = item.mediaRef?.copy())
    },
)

/* --------------------------------------------------------------- factory */

fun createOutboxStore(options: OutboxStoreOptions): OutboxStore {
    val kv = options.kv
    val fs = options.fs
    val outboxDir = options.outboxDir
    val now = options.now
    val logError = options.logError
    val entriesByUser = HashMap<String, List<OutboxEntry>>()
    val persistErrors = HashMap<String, Throwable>()
    val pendingClears = HashSet<String>()
    val failedLoads = HashSet<String>()
    val epochs = HashMap<String, Int>()
    val listeners = HashSet<() -> Unit>()
    val countListeners = HashSet<() -> Unit>()
    val writeMutex = Mutex()

    fun notifyListeners() {
        for (listener in listeners.toList()) runCatching { listener() }
        for (listener in countListeners.toList()) runCatching { listener() }
    }

    fun epochOf(userId: String): Int = epochs[userId] ?: 0
    fun bumpEpoch(userId: String) {
        epochs[userId] = epochOf(userId) + 1
    }

    suspend fun persistWithRetry(userId: String, entries: List<OutboxEntry>): Boolean {
        val text = OutboxCodec.encode(entries)
        var lastError: Throwable? = null
        for (attempt in 0 until 3) {
            try {
                kv.setItem(outboxStorageKey(userId), text)
                persistErrors.remove(userId)
                pendingClears.remove(userId)
                return true
            } catch (cause: Exception) {
                lastError = cause
                if (attempt < 2) delay(10)
            }
        }
        persistErrors[userId] = lastError ?: IllegalStateException("write failed")
        runCatching { logError(lastError) }
        return false
    }

    suspend fun removeWithRetry(userId: String): Boolean {
        var lastError: Throwable? = null
        for (attempt in 0 until 3) {
            try {
                kv.removeItem(outboxStorageKey(userId))
                persistErrors.remove(userId)
                pendingClears.remove(userId)
                return true
            } catch (cause: Exception) {
                lastError = cause
                if (attempt < 2) delay(10)
            }
        }
        persistErrors[userId] = lastError ?: IllegalStateException("remove failed")
        pendingClears.add(userId)
        runCatching { logError(lastError) }
        return false
    }

    suspend fun readStoredEntries(userId: String): List<OutboxEntry> = try {
        OutboxCodec.parseStored(kv.getItem(outboxStorageKey(userId)))
    } catch (cause: Exception) {
        persistErrors[userId] = cause
        runCatching { logError(cause) }
        emptyList()
    }

    suspend fun ensureLoadedInTask(userId: String): List<OutboxEntry> {
        entriesByUser[userId]?.let { return it }
        val epoch = epochOf(userId)
        val raw: String?
        try {
            raw = kv.getItem(outboxStorageKey(userId))
            if (failedLoads.remove(userId)) persistErrors.remove(userId)
        } catch (cause: Exception) {
            failedLoads.add(userId)
            persistErrors[userId] = cause
            runCatching { logError(cause) }
            throw OutboxStoreError("read_failed", "Couldn't load queued messages on this device. Try again.")
        }
        if (epochOf(userId) != epoch) return entriesByUser[userId] ?: emptyList()
        val parsed = OutboxCodec.parseStored(raw)
        val reset = resetStaleOutboxEntries(parsed)
        entriesByUser[userId] = reset
        if (raw != null && reset != parsed) {
            persistWithRetry(userId, reset)
        }
        return reset
    }

    fun entriesOf(userId: String): List<OutboxEntry> = entriesByUser[userId] ?: emptyList()

    fun entryDir(entryId: String): String? {
        val dir = outboxDir ?: return null
        val base = if (dir.endsWith("/")) dir else "$dir/"
        return "$base$entryId/"
    }

    suspend fun removeEntryMedia(entryId: String) {
        val dir = entryDir(entryId) ?: return
        runCatching { fs.remove(dir) }
    }

    suspend fun mediaExists(media: OutboxMedia): Boolean {
        if (!media.uploadedMediaId.isNullOrEmpty() || !media.mediaRef?.id.isNullOrEmpty()) return true
        if (media.localUri.isEmpty()) return false
        return try {
            fs.exists(media.localUri)
        } catch (_: Exception) {
            false
        }
    }

    suspend fun persistMediaInputs(
        entryId: String,
        inputs: List<OutboxMediaInput>,
    ): List<OutboxMedia> {
        val result = ArrayList<OutboxMedia>()
        var createdDir = false
        try {
            for (input in inputs) {
                val kind = resolveOutboxKind(input)
                val uploadedId = input.uploadedMediaId ?: input.mediaRef?.id
                if (!uploadedId.isNullOrEmpty()) {
                    val ref = input.mediaRef
                    result.add(
                        OutboxMedia(
                            fileName = input.fileName ?: ref?.fileName ?: uploadedId,
                            mime = input.mime ?: ref?.mimeType ?: "application/octet-stream",
                            localUri = "",
                            kind = kind,
                            viewOnce = input.viewOnce ?: ref?.viewOnce ?: false,
                            voiceNote = input.voiceNote ?: false,
                            width = input.width ?: ref?.width,
                            height = input.height ?: ref?.height,
                            durationMs = input.durationMs ?: ref?.durationMs,
                            uploadedMediaId = uploadedId,
                            mediaRef = ref,
                            sizeBytes = input.sizeBytes ?: ref?.sizeBytes ?: 0L,
                            convertImagesToJpeg = input.convertImagesToJpeg,
                        ),
                    )
                    continue
                }
                val asset = input.asset
                if (asset == null || asset.file.path.isEmpty()) {
                    throw OutboxStoreError("media_missing", "The attachment is no longer on this device.")
                }
                val fileName = safeOutboxFileName(
                    input.fileName ?: asset.name,
                    defaultOutboxFileNameForMime(input.mime ?: asset.type),
                )
                val mime = (input.mime ?: asset.type).ifEmpty { "application/octet-stream" }
                val dir = entryDir(entryId)
                if (dir == null) {
                    result.add(
                        OutboxMedia(
                            fileName = fileName,
                            mime = mime,
                            localUri = asset.file.path,
                            kind = kind,
                            viewOnce = input.viewOnce == true,
                            voiceNote = input.voiceNote == true,
                            width = input.width ?: asset.width,
                            height = input.height ?: asset.height,
                            durationMs = input.durationMs ?: asset.durationMs,
                            sizeBytes = input.sizeBytes ?: asset.size ?: 0L,
                            convertImagesToJpeg = input.convertImagesToJpeg,
                        ),
                    )
                    continue
                }
                try {
                    if (!createdDir) {
                        fs.ensureDir(dir)
                        createdDir = true
                    }
                    val target = "$dir$fileName"
                    fs.copy(asset.file.path, target)
                    var size = input.sizeBytes ?: asset.size
                    if (size == null) size = runCatching { fs.size(target) }.getOrNull()
                    result.add(
                        OutboxMedia(
                            fileName = fileName,
                            mime = mime,
                            localUri = target,
                            kind = kind,
                            viewOnce = input.viewOnce == true,
                            voiceNote = input.voiceNote == true,
                            width = input.width ?: asset.width,
                            height = input.height ?: asset.height,
                            durationMs = input.durationMs ?: asset.durationMs,
                            sizeBytes = size,
                            convertImagesToJpeg = input.convertImagesToJpeg,
                        ),
                    )
                } catch (cause: Exception) {
                    if (cause is OutboxStoreError) throw cause
                    throw OutboxStoreError("media_missing", "The attachment is no longer on this device.")
                }
            }
            return result
        } catch (cause: Exception) {
            if (createdDir) {
                val dir = entryDir(entryId)
                if (dir != null) runCatching { fs.remove(dir) }
            }
            throw cause
        }
    }

    suspend fun cleanupOrphansTask(): OutboxOrphanGcResult {
        val stats = OutboxOrphanGcResult()
        if (outboxDir == null || failedLoads.isNotEmpty()) return stats
        val base = if (outboxDir.endsWith("/")) outboxDir else "$outboxDir/"
        val keys = try {
            kv.getAllKeys()
        } catch (cause: Exception) {
            runCatching { logError(cause) }
            return stats
        }
        val refs = HashMap<String, MutableSet<String>>()
        fun addEntries(entries: List<OutboxEntry>) {
            for (entry in entries) {
                val names = refs.getOrPut(entry.id) { HashSet() }
                for (media in entry.media) {
                    if (!media.localUri.startsWith(base)) continue
                    val rel = media.localUri.substring(base.length)
                    val slash = rel.indexOf('/')
                    if (slash <= 0) continue
                    if (rel.substring(0, slash) != entry.id) continue
                    val name = rel.substring(slash + 1)
                    if (name.isNotEmpty()) names.add(name)
                }
            }
        }
        for (entries in entriesByUser.values) addEntries(entries)
        for (key in keys) {
            if (!key.startsWith(OUTBOX_KEY_PREFIX)) continue
            val userId = key.substring(OUTBOX_KEY_PREFIX.length)
            if (entriesByUser.containsKey(userId)) continue
            val raw = try {
                kv.getItem(key)
            } catch (cause: Exception) {
                runCatching { logError(cause) }
                return stats
            }
            addEntries(OutboxCodec.parseStored(raw))
        }
        val top = try {
            fs.list(base) ?: return stats
        } catch (_: Exception) {
            return stats
        }
        for (rawName in top) {
            val name = rawName.trimEnd('/').split('/').lastOrNull().orEmpty()
            if (name.isEmpty()) continue
            val dirUri = "$base$name/"
            val expected = refs[name]
            if (expected == null) {
                try {
                    val children = fs.list(dirUri)
                    if (children == null) {
                        runCatching { fs.remove("$base$name") }
                        stats.removedFiles += 1
                    } else {
                        fs.remove(dirUri)
                        stats.removedDirs += 1
                    }
                } catch (_: Exception) {
                    runCatching { fs.remove("$base$name") }
                    stats.removedFiles += 1
                }
                continue
            }
            val children = try {
                fs.list(dirUri) ?: emptyList()
            } catch (_: Exception) {
                continue
            }
            for (child in children) {
                val fileName = child.trimEnd('/').split('/').lastOrNull().orEmpty()
                if (fileName.isEmpty() || expected.contains(fileName)) continue
                runCatching { fs.remove(dirUri + fileName) }
                stats.removedFiles += 1
            }
            if (expected.isEmpty()) {
                runCatching { fs.remove(dirUri) }
                stats.removedDirs += 1
            }
        }
        return stats
    }

    return object : OutboxStore {
        override val outboxDir: String? = options.outboxDir

        override suspend fun loadUser(userId: String): List<OutboxEntry> = writeMutex.withLock {
            val before = entriesByUser.containsKey(userId)
            val entries = ensureLoadedInTask(userId)
            if (!before) notifyListeners()
            entries
        }

        override fun isLoaded(userId: String): Boolean = entriesByUser.containsKey(userId)

        override fun getEntries(userId: String): List<OutboxEntry> = entriesOf(userId)

        override fun getEntry(userId: String, entryId: String): OutboxEntry? =
            entriesOf(userId).firstOrNull { it.id == entryId }

        override fun getCounts(userId: String): OutboxCounts = outboxCounts(entriesOf(userId))

        override fun subscribe(listener: () -> Unit): () -> Unit {
            listeners.add(listener)
            return { listeners.remove(listener) }
        }

        override fun subscribeCount(listener: () -> Unit): () -> Unit {
            countListeners.add(listener)
            return { countListeners.remove(listener) }
        }

        override suspend fun enqueueEntry(
            userId: String,
            input: OutboxEntryInput,
            mediaInputs: List<OutboxMediaInput>,
            options: EnqueueOptions,
        ): OutboxEnqueueResult {
            loadUser(userId)
            val current = entriesOf(userId)
            val clientId = input.clientId?.trim()?.takeIf { it.isNotEmpty() }
                ?: input.body.clientId?.trim()?.takeIf { it.isNotEmpty() }
            if (clientId != null) {
                val existing = current.firstOrNull { it.clientId.trim() == clientId }
                if (existing != null) {
                    return OutboxEnqueueResult(current, existing, OutboxEnqueueDuplicate.ClientId)
                }
            }
            val previewMedia = mediaInputs.map { item ->
                val uploadedId = item.uploadedMediaId ?: item.mediaRef?.id
                val size = item.sizeBytes ?: item.asset?.size ?: 0L
                OutboxMedia(
                    fileName = item.fileName ?: item.asset?.name ?: item.mediaRef?.fileName ?: "",
                    mime = item.mime ?: item.asset?.type ?: item.mediaRef?.mimeType ?: "",
                    localUri = "",
                    kind = resolveOutboxKind(item),
                    uploadedMediaId = uploadedId,
                    mediaRef = item.mediaRef,
                    sizeBytes = size.takeIf { it > 0L },
                    convertImagesToJpeg = item.convertImagesToJpeg,
                )
            }
            val enqueueOptions = EnqueueOptions(
                now = options.now,
                messages = options.messages,
                idFactory = options.idFactory,
            )
            val precheck = enqueueOutboxEntry(
                current,
                OutboxEntryInput(
                    id = input.id ?: "precheck",
                    clientId = input.clientId,
                    userId = userId,
                    chatId = input.chatId,
                    body = input.body,
                    media = previewMedia,
                    createdAt = input.createdAt,
                    optimisticId = input.optimisticId,
                ),
                enqueueOptions,
            )
            if (precheck.duplicate != null || precheck.reason != null) return precheck
            val entryId = input.id?.trim()?.takeIf { it.isNotEmpty() }
                ?: options.idFactory?.invoke()
                ?: MessageCache.createClientId()
            val epoch = epochOf(userId)
            val media = if (mediaInputs.isNotEmpty()) {
                persistMediaInputs(entryId, mediaInputs)
            } else {
                input.media.map(::cloneOutboxMedia)
            }
            return writeMutex.withLock {
                if (epochOf(userId) != epoch) {
                    if (mediaInputs.isNotEmpty()) removeEntryMedia(entryId)
                    return@withLock OutboxEnqueueResult(entriesOf(userId), null, null)
                }
                val latest = ensureLoadedInTask(userId)
                val result = enqueueOutboxEntry(
                    latest,
                    OutboxEntryInput(
                        id = entryId,
                        clientId = input.clientId,
                        userId = userId,
                        chatId = input.chatId,
                        body = input.body,
                        media = media,
                        createdAt = input.createdAt,
                        optimisticId = input.optimisticId,
                    ),
                    enqueueOptions,
                )
                if (result.entry == null || result.duplicate != null || result.reason != null) {
                    if (mediaInputs.isNotEmpty()) removeEntryMedia(entryId)
                    return@withLock result
                }
                entriesByUser[userId] = result.entries
                val ok = persistWithRetry(userId, result.entries)
                if (!ok) {
                    entriesByUser[userId] = resetStaleOutboxEntries(latest)
                    if (mediaInputs.isNotEmpty()) removeEntryMedia(entryId)
                    throw OutboxStoreError(
                        "persist_failed",
                        "Couldn't save the message on this device. Try again.",
                    )
                }
                notifyListeners()
                result
            }
        }

        override suspend fun mutate(
            userId: String,
            transform: (List<OutboxEntry>) -> List<OutboxEntry>,
        ): List<OutboxEntry> = writeMutex.withLock {
            val current = ensureLoadedInTask(userId)
            val next = transform(current)
            if (next === current) return@withLock current
            entriesByUser[userId] = next
            val ok = persistWithRetry(userId, next)
            if (!ok) {
                entriesByUser[userId] = resetStaleOutboxEntries(current)
                throw OutboxStoreError(
                    "persist_failed",
                    "Couldn't save the message on this device. Try again.",
                )
            }
            notifyListeners()
            next
        }

        override suspend fun replaceEntry(userId: String, entry: OutboxEntry): List<OutboxEntry> =
            writeMutex.withLock {
                val current = ensureLoadedInTask(userId)
                val index = current.indexOfFirst { it.id == entry.id }
                if (index == -1) return@withLock current
                val next = current.toMutableList()
                next[index] = entry
                entriesByUser[userId] = next
                val ok = persistWithRetry(userId, next)
                if (!ok) {
                    entriesByUser[userId] = resetStaleOutboxEntries(current)
                    throw OutboxStoreError(
                        "persist_failed",
                        "Couldn't save the message on this device. Try again.",
                    )
                }
                notifyListeners()
                next
            }

        override suspend fun removeEntry(
            userId: String,
            entryId: String,
            deleteMedia: Boolean,
        ): List<OutboxEntry> = writeMutex.withLock {
            val current = ensureLoadedInTask(userId)
            val updated = removeOutboxEntry(current, entryId)
            if (updated === current) return@withLock current
            entriesByUser[userId] = updated
            val ok = persistWithRetry(userId, updated)
            if (!ok) {
                entriesByUser[userId] = resetStaleOutboxEntries(current)
                throw OutboxStoreError(
                    "persist_failed",
                    "Couldn't save the message on this device. Try again.",
                )
            }
            if (deleteMedia) removeEntryMedia(entryId)
            notifyListeners()
            updated
        }

        override suspend fun clearUser(userId: String) {
            writeMutex.withLock {
                bumpEpoch(userId)
                val entries = entriesByUser[userId] ?: readStoredEntries(userId)
                entriesByUser.remove(userId)
                failedLoads.remove(userId)
                removeWithRetry(userId)
                for (entry in entries) removeEntryMedia(entry.id)
                notifyListeners()
            }
        }

        override suspend fun clearAll() {
            writeMutex.withLock {
                val keys = try {
                    kv.getAllKeys()
                } catch (_: Exception) {
                    emptyList()
                }
                val users = LinkedHashSet<String>()
                users.addAll(entriesByUser.keys)
                for (key in keys) {
                    if (key.startsWith(OUTBOX_KEY_PREFIX)) {
                        users.add(key.substring(OUTBOX_KEY_PREFIX.length))
                    }
                }
                for (userId in users) bumpEpoch(userId)
                entriesByUser.clear()
                failedLoads.clear()
                for (userId in users) removeWithRetry(userId)
                if (outboxDir != null) runCatching { fs.remove(outboxDir) }
                notifyListeners()
            }
        }

        override fun getPersistError(userId: String): Throwable? = persistErrors[userId]

        override suspend fun retryPersist(userId: String): Boolean = writeMutex.withLock {
            if (pendingClears.contains(userId)) return@withLock removeWithRetry(userId)
            if (!entriesByUser.containsKey(userId)) {
                return@withLock try {
                    ensureLoadedInTask(userId)
                    notifyListeners()
                    true
                } catch (_: Exception) {
                    false
                }
            }
            val current = entriesOf(userId)
            val sanitized = resetStaleOutboxEntries(current)
            if (sanitized !== current) entriesByUser[userId] = sanitized
            val ok = persistWithRetry(userId, sanitized)
            if (ok && sanitized !== current) notifyListeners()
            ok
        }

        override suspend fun cleanupOrphans(): OutboxOrphanGcResult =
            writeMutex.withLock { cleanupOrphansTask() }

        override suspend fun mediaFileExists(media: OutboxMedia): Boolean = mediaExists(media)

        override suspend fun deleteEntryMedia(entryId: String) = removeEntryMedia(entryId)

        override fun knownUserIds(): List<String> = entriesByUser.keys.toList()
    }
}

private fun cloneOutboxMedia(media: OutboxMedia): OutboxMedia =
    media.copy(mediaRef = media.mediaRef?.copy())

/** File-backed kv adapter for the Android runtime (keys are filenames). */
class FileOutboxKv(private val directory: java.io.File) : OutboxKv {
    private fun fileFor(key: String) = java.io.File(directory, key.replace('/', '_'))

    override suspend fun getItem(key: String): String? = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
        val file = fileFor(key)
        try {
            if (file.exists()) file.readText() else null
        } catch (error: Exception) {
            throw error
        }
    }

    override suspend fun setItem(key: String, value: String) {
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            directory.mkdirs()
            val file = fileFor(key)
            val tmp = java.io.File(directory, "${file.name}.tmp")
            tmp.writeText(value)
            if (!tmp.renameTo(file)) {
                file.writeText(value)
                tmp.delete()
            }
        }
    }

    override suspend fun removeItem(key: String) {
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            val file = fileFor(key)
            if (file.exists() && !file.delete()) error("delete failed")
        }
    }

    override suspend fun getAllKeys(): List<String> = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
        directory.list()?.toList() ?: emptyList()
    }
}

/** Outbox filesystem adapter on app-private storage. */
class FileOutboxFs : OutboxFs {
    override suspend fun ensureDir(path: String) {
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            java.io.File(path).mkdirs()
        }
    }

    override suspend fun copy(from: String, to: String) {
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            val source = java.io.File(from)
            if (!source.exists()) error("missing source")
            val target = java.io.File(to)
            target.parentFile?.mkdirs()
            source.copyTo(target, overwrite = true)
        }
    }

    override suspend fun exists(uri: String): Boolean =
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            if (uri.startsWith("blob:") || uri.startsWith("data:")) true
            else java.io.File(uri).exists()
        }

    override suspend fun remove(uri: String) {
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            val file = java.io.File(uri)
            if (file.exists()) file.deleteRecursively()
        }
    }

    override suspend fun size(uri: String): Long? =
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            val file = java.io.File(uri)
            if (file.exists()) file.length() else null
        }

    override suspend fun list(uri: String): List<String>? =
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            val file = java.io.File(uri)
            if (file.isDirectory) file.list()?.toList() ?: emptyList() else null
        }
}
