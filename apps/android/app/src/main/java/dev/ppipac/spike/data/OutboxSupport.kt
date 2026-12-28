package dev.ppipac.spike.data

import java.io.File

/**
 * Pure helpers connecting the outbox to uploads and the message cache, ported
 * from `apps/mobile/lib/outbox-upload.ts` and `lib/outbox-reconcile.ts`.
 */

/** Translation from persisted outbox media to the composer's upload asset. */
fun outboxUploadAsset(media: OutboxMedia): UploadAsset = UploadAsset(
    file = File(media.localUri),
    name = media.fileName.ifEmpty { "attachment" },
    type = media.mime.ifEmpty { "application/octet-stream" },
    size = media.sizeBytes,
    width = media.width,
    height = media.height,
    durationMs = media.durationMs,
)

/** `outboxUploadOptions`: voice records upload as audio with voice_note. */
fun outboxUploadKind(media: OutboxMedia): String =
    if (media.kind == "voice") "audio" else media.kind

fun outboxUploadIsVoiceNote(media: OutboxMedia): Boolean =
    media.voiceNote || media.kind == "voice"

/** Rebuild the composer-style media input for a failed-bubble retry. */
fun outboxLocalMediaInput(
    marker: OutboxLocalMediaMarker,
    viewOnce: Boolean = false,
): OutboxMediaInput {
    val voiceNote = marker.voiceNote
    val kind = if (voiceNote) "voice" else marker.kind
    return OutboxMediaInput(
        asset = UploadAsset(
            file = File(marker.uri),
            name = marker.name,
            type = marker.mime,
            size = marker.size,
            width = marker.width,
            height = marker.height,
            durationMs = marker.durationMs,
        ),
        kind = kind,
        fileName = marker.name,
        mime = marker.mime,
        viewOnce = viewOnce || marker.viewOnce,
        voiceNote = voiceNote,
        width = marker.width,
        height = marker.height,
        durationMs = marker.durationMs,
        sizeBytes = marker.size,
    )
}

/* ------------------------------------------------------------ reconcile */

data class OutboxFailureReconcile(
    val code: String,
    val metadata: Map<String, Any?>,
)

private fun savedWithClientId(entry: OutboxEntry, saved: Message): Message =
    saved.copy(clientId = saved.clientId ?: entry.clientId)

/** Replace/patch the loaded log with the server's accepted row. */
fun applyOutboxSentToPages(
    messages: List<Message>,
    entry: OutboxEntry,
    saved: Message,
): List<Message> {
    val reconciled = savedWithClientId(entry, saved)
    val optimisticId = entry.optimisticId
    return if (!optimisticId.isNullOrEmpty()) {
        MessageCache.replaceOptimistic(messages, optimisticId, reconciled)
    } else {
        MessageCache.insertMessage(messages, reconciled)
    }
}

/** Mark the still-pending optimistic row failed with retryable error copy. */
fun applyOutboxFailedToPages(
    messages: List<Message>,
    entry: OutboxEntry,
    failure: OutboxFailureReconcile,
): List<Message> = MessageCache.patchMessageInPlace(
    messages = messages,
    targetId = entry.optimisticId ?: "",
    targetClientId = entry.clientId,
    onlyStatuses = setOf("pending", "failed"),
) { message ->
    message.copy(
        status = "failed",
        pending = false,
        failed = true,
        rawMetadata = failure.metadata,
    )
}

/** After one media upload lands, show its server media id on the bubble. */
fun applyOutboxMediaUploadedToPages(
    messages: List<Message>,
    entry: OutboxEntry,
    mediaId: String,
): List<Message> = MessageCache.patchMessageInPlace(
    messages = messages,
    targetId = entry.optimisticId ?: "",
    targetClientId = entry.clientId,
    onlyStatuses = setOf("pending"),
) { message -> message.copy(pendingMediaId = mediaId) }

/** Update the inbox preview row for a reconciled outgoing message. */
fun applyOutboxSentToChatRows(
    chats: List<Chat>,
    entry: OutboxEntry,
    saved: Message,
): List<Chat> = MessageCache.applyMessageToChats(
    chats = chats,
    message = savedWithClientId(entry, saved),
    activeChatId = null,
)
