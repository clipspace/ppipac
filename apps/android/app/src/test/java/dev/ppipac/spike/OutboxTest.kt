package dev.ppipac.spike

import dev.ppipac.spike.data.ApiException
import dev.ppipac.spike.data.OutboxEntry
import dev.ppipac.spike.data.OutboxEntryInput
import dev.ppipac.spike.data.OutboxFailureClass
import dev.ppipac.spike.data.OutboxLocalMediaMarker
import dev.ppipac.spike.data.OutboxLocalMediaMarkerFallback
import dev.ppipac.spike.data.OutboxMedia
import dev.ppipac.spike.data.OutboxMessageBody
import dev.ppipac.spike.data.OutboxQuotaReason
import dev.ppipac.spike.data.OutboxStatus
import dev.ppipac.spike.data.EnqueueOptions
import dev.ppipac.spike.data.Message
import dev.ppipac.spike.data.OUTBOX_BACKOFF_MS
import dev.ppipac.spike.data.OUTBOX_MAX_BYTES
import dev.ppipac.spike.data.OUTBOX_MAX_ENTRIES
import dev.ppipac.spike.data.checkOutboxQuota
import dev.ppipac.spike.data.classifyOutboxFailure
import dev.ppipac.spike.data.decodeOutboxLocalMediaMarker
import dev.ppipac.spike.data.encodeOutboxLocalMediaMarker
import dev.ppipac.spike.data.enqueueOutboxEntry
import dev.ppipac.spike.data.findOutboxEntryByClientId
import dev.ppipac.spike.data.isOutboxLocalMediaMarker
import dev.ppipac.spike.data.markOutboxFailed
import dev.ppipac.spike.data.markOutboxPaused
import dev.ppipac.spike.data.markOutboxRetryable
import dev.ppipac.spike.data.markOutboxSending
import dev.ppipac.spike.data.markOutboxSent
import dev.ppipac.spike.data.markOutboxUploading
import dev.ppipac.spike.data.nextAttemptAt
import dev.ppipac.spike.data.nextOutboxWakeAt
import dev.ppipac.spike.data.orderOutboxEntries
import dev.ppipac.spike.data.outboxCounts
import dev.ppipac.spike.data.outboxErrorCode
import dev.ppipac.spike.data.outboxErrorText
import dev.ppipac.spike.data.outboxSendBody
import dev.ppipac.spike.data.outboxSendErrorMetadata
import dev.ppipac.spike.data.parseServerSendError
import dev.ppipac.spike.data.pauseOutboxEntries
import dev.ppipac.spike.data.requeueFailedOutboxEntry
import dev.ppipac.spike.data.resetStaleOutboxEntries
import dev.ppipac.spike.data.resumePausedOutboxEntries
import dev.ppipac.spike.data.retryDelayMs
import dev.ppipac.spike.data.selectNextOutboxEntry
import dev.ppipac.spike.data.updateOutboxMedia
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class OutboxTest {

    private fun entry(
        id: String,
        overrides: OutboxEntry.() -> OutboxEntry = { this },
    ): OutboxEntry = OutboxEntry(
        id = id,
        clientId = "client-$id",
        userId = "u1",
        chatId = "chat-1",
        body = OutboxMessageBody(clientId = "client-$id", text = id),
        media = emptyList(),
        createdAt = 100L,
        attempts = 0,
        status = OutboxStatus.Queued,
    ).overrides()

    @Test
    fun classifiesRetryablePausedAndPermanentFailures() {
        val retryable = listOf(
            mapOf("status" to 0, "code" to "network_error"),
            mapOf("status" to 0, "code" to "timeout"),
            mapOf("status" to 500, "code" to "internal_error"),
            mapOf("status" to 502, "code" to "bridge_unavailable"),
            mapOf("status" to 503, "code" to "unavailable"),
            mapOf("status" to 0, "code" to "not_connected"),
            mapOf("status" to 429, "code" to "rate_limited"),
            mapOf("status" to 408, "code" to "timeout"),
            mapOf("code" to "unconfirmed"),
            mapOf("code" to "http_502"),
            mapOf("code" to "http_503"),
            mapOf("code" to "http_408"),
            mapOf("code" to "http_500"),
            mapOf("code" to "bridge_error"),
            mapOf("code" to "bridge_timeout"),
            mapOf("code" to "internal_error"),
        )
        retryable.forEach { assertEquals(OutboxFailureClass.Retryable, classifyOutboxFailure(it)) }
        val paused = listOf(
            mapOf("status" to 401, "code" to "unauthorized"),
            mapOf("status" to 423, "code" to "locked"),
            mapOf("status" to 0, "code" to "locked"),
            mapOf("status" to 400, "code" to "unauthorized"),
            mapOf("code" to "http_401"),
            ApiException(401, "unauthorized", "no"),
        )
        paused.forEach { assertEquals(OutboxFailureClass.Paused, classifyOutboxFailure(it)) }
        val permanent = listOf(
            mapOf("status" to 400, "code" to "bad_request"),
            mapOf("status" to 404, "code" to "not_found"),
            mapOf("status" to 409, "code" to "unsupported_capability"),
            mapOf("status" to 413, "code" to "payload_too_large"),
            mapOf("status" to 422, "code" to "unprocessable"),
            mapOf("code" to "bridge_config"),
            mapOf("code" to "http_400"),
            mapOf("status" to 0, "code" to "not_configured"),
            mapOf("status" to 0, "code" to "aborted"),
            RuntimeException("local bug"),
            null,
            "boom",
        )
        permanent.forEach { assertEquals(OutboxFailureClass.Permanent, classifyOutboxFailure(it)) }
    }

    @Test
    fun permanentDomainCodesWinOver5xxStatus() {
        assertEquals(
            OutboxFailureClass.Permanent,
            classifyOutboxFailure(mapOf("status" to 502, "code" to "bridge_config")),
        )
        assertEquals(
            OutboxFailureClass.Retryable,
            classifyOutboxFailure(mapOf("status" to 500, "code" to "internal_error")),
        )
        assertEquals(
            OutboxFailureClass.Retryable,
            classifyOutboxFailure(mapOf("status" to 502, "code" to "bridge_unavailable")),
        )
        assertEquals(
            OutboxFailureClass.Permanent,
            classifyOutboxFailure(mapOf("status" to 500, "code" to "payload_too_large")),
        )
    }

    @Test
    fun derivesStableSendErrorMetadata() {
        assertEquals("payload_too_large", outboxErrorCode(mapOf("status" to 413, "code" to "payload_too_large")))
        assertEquals("http_418", outboxErrorCode(mapOf("status" to 418)))
        assertEquals("outbox_failed", outboxErrorCode(RuntimeException("x")))
        assertEquals("too big", outboxErrorText(mapOf("code" to "too_large", "message" to "too big")))
        assertEquals("too_large", outboxErrorText(mapOf("code" to "too_large")))
        val meta = outboxSendErrorMetadata(mapOf("status" to 413, "code" to "payload_too_large"), 1_700_000_000_000L)
        @Suppress("UNCHECKED_CAST")
        val sendError = meta["send_error"] as Map<String, Any?>
        assertEquals("payload_too_large", sendError["code"])
        assertEquals("2023-11-14T22:13:20Z", sendError["at"])
    }

    @Test
    fun backoffUsesTwoFiveFifteenSixtyCap() {
        assertEquals(listOf(2_000L, 5_000L, 15_000L, 60_000L), OUTBOX_BACKOFF_MS)
        assertEquals(2_000L, retryDelayMs(1))
        assertEquals(5_000L, retryDelayMs(2))
        assertEquals(15_000L, retryDelayMs(3))
        assertEquals(60_000L, retryDelayMs(4))
        assertEquals(60_000L, retryDelayMs(5))
        assertEquals(60_000L, retryDelayMs(50))
        assertEquals(2_000L, retryDelayMs(0))
        assertEquals(15_000L, nextAttemptAt(10_000L, 2))
    }

    @Test
    fun retryableFailureIncrementsAttemptsAndBacksOff() {
        val first = markOutboxRetryable(
            listOf(entry("a")),
            "a",
            mapOf("status" to 0, "code" to "network_error"),
            1_000L,
        )[0]
        assertEquals(OutboxStatus.Queued, first.status)
        assertEquals(1, first.attempts)
        assertEquals(3_000L, first.nextAttemptAt)
        assertTrue(!first.lastError.isNullOrEmpty())
        val second = markOutboxRetryable(
            listOf(first),
            "a",
            mapOf("status" to 0, "code" to "timeout"),
            3_000L,
        )[0]
        assertEquals(2, second.attempts)
        assertEquals(8_000L, second.nextAttemptAt)
    }

    @Test
    fun enqueueAddsOneClientIdAndStripsBodyMediaIds() {
        val result = enqueueOutboxEntry(
            emptyList(),
            OutboxEntryInput(
                userId = "u1",
                chatId = "c1",
                body = OutboxMessageBody(
                    clientId = "cid-1",
                    text = "hello",
                    replyTo = "m0",
                    mediaIds = listOf("m1"),
                    mentions = listOf("p1"),
                    mentionAll = true,
                ),
                media = listOf(
                    OutboxMedia(
                        fileName = "a.jpg",
                        mime = "image/jpeg",
                        localUri = "file:///doc/outbox/x/a.jpg",
                        kind = "image",
                        sizeBytes = 10L,
                    ),
                ),
            ),
            EnqueueOptions(now = 5_000L, idFactory = { "entry-1" }),
        )
        assertNull(result.duplicate)
        val entry = result.entry!!
        assertEquals("entry-1", entry.id)
        assertEquals("cid-1", entry.clientId)
        assertEquals(OutboxStatus.Queued, entry.status)
        assertEquals(5_000L, entry.createdAt)
        assertEquals(0, entry.attempts)
        assertEquals("m0", entry.body.replyTo)
        assertEquals(listOf("p1"), entry.body.mentions)
        assertEquals(true, entry.body.mentionAll)
        assertNull(entry.body.mediaIds)
        assertEquals("file:///doc/outbox/x/a.jpg", entry.media[0].localUri)
        val sent = outboxSendBody(entry.copy(media = listOf(entry.media[0].copy(uploadedMediaId = "server-media"))))
        assertEquals("cid-1", sent.clientId)
        assertEquals(listOf("server-media"), sent.mediaIds)
        assertEquals("hello", sent.text)
        assertEquals("m0", sent.replyTo)
    }

    @Test
    fun dedupesByClientId() {
        val first = enqueueOutboxEntry(
            emptyList(),
            OutboxEntryInput(
                userId = "u1",
                chatId = "c1",
                body = OutboxMessageBody(clientId = "same", text = "one"),
            ),
            EnqueueOptions(idFactory = { "entry-1" }),
        )
        val again = enqueueOutboxEntry(
            first.entries,
            OutboxEntryInput(
                userId = "u1",
                chatId = "c1",
                body = OutboxMessageBody(clientId = "same", text = "one"),
            ),
            EnqueueOptions(idFactory = { "entry-2" }),
        )
        assertEquals(dev.ppipac.spike.data.OutboxEnqueueDuplicate.ClientId, again.duplicate)
        assertEquals(1, again.entries.size)
        assertEquals("entry-1", again.entry?.id)
    }

    private fun message(
        id: String = "local:1",
        status: String = "pending",
        pendingMediaId: String? = "media-1",
        text: String? = "cap",
        clientId: String? = "other",
        rawMetadata: Map<String, Any?>? = null,
    ) = Message(
        id = id,
        chatId = "c1",
        senderId = "u1",
        senderName = null,
        direction = "outgoing",
        kind = "image",
        text = text,
        timestamp = "2026-12-19T08:00:00Z",
        status = status,
        deleted = false,
        clientId = clientId,
        pendingMediaId = pendingMediaId,
        rawMetadata = rawMetadata,
    )

    @Test
    fun dedupesDuplicateMediaAgainstExistingOutgoingMessages() {
        val message = message()
        val result = enqueueOutboxEntry(
            emptyList(),
            OutboxEntryInput(
                userId = "u1",
                chatId = "c1",
                body = OutboxMessageBody(clientId = "new", text = "cap"),
                media = listOf(
                    OutboxMedia(
                        fileName = "a.jpg",
                        mime = "image/jpeg",
                        localUri = "file:///a.jpg",
                        kind = "image",
                        uploadedMediaId = "media-1",
                    ),
                ),
            ),
            EnqueueOptions(messages = listOf(message), idFactory = { "entry-1" }),
        )
        assertEquals(dev.ppipac.spike.data.OutboxEnqueueDuplicate.Message, result.duplicate)
        assertSame(message, result.duplicateMessage)
        assertNull(result.entry)
    }

    @Test
    fun dedupesLinkedCaptionDuplicateForMediaGroup() {
        val mediaRow = message(
            id = "m-media",
            status = "sent",
            pendingMediaId = null,
            text = null,
            clientId = "ppipac:media",
            rawMetadata = mapOf("media_group_id" to "g1", "media_group_role" to "media"),
        ).copy(media = dev.ppipac.spike.data.MediaRef(
            id = "media-1", kind = "image", mimeType = "image/jpeg", fileName = null,
            sizeBytes = 0, width = null, height = null, durationMs = null,
            thumbnailAvailable = false, viewOnce = false,
        ))
        val captionRow = message(
            id = "m-cap",
            status = "failed",
            pendingMediaId = null,
            text = "cap",
            clientId = "ppipac:caption",
            rawMetadata = mapOf("media_group_id" to "g1", "media_group_role" to "caption"),
        ).copy(media = null)
        val result = enqueueOutboxEntry(
            emptyList(),
            OutboxEntryInput(
                userId = "u1",
                chatId = "c1",
                body = OutboxMessageBody(clientId = "new", text = "cap"),
                media = listOf(
                    OutboxMedia(
                        fileName = "a.jpg",
                        mime = "image/jpeg",
                        localUri = "file:///a.jpg",
                        kind = "image",
                        uploadedMediaId = "media-1",
                    ),
                ),
            ),
            EnqueueOptions(messages = listOf(mediaRow, captionRow)),
        )
        assertEquals(dev.ppipac.spike.data.OutboxEnqueueDuplicate.Message, result.duplicate)
        assertEquals("m-cap", result.duplicateMessage?.id)
    }

    @Test
    fun keepsGlobalCreationOrderAndFifoPerChat() {
        val entries = listOf(
            entry("late", { copy(chatId = "c1", createdAt = 300L) }),
            entry("other", { copy(chatId = "c2", createdAt = 200L) }),
            entry("early", { copy(chatId = "c1", createdAt = 100L) }),
        )
        assertEquals(listOf("early", "other", "late"), orderOutboxEntries(entries).map { it.id })
        assertEquals("early", selectNextOutboxEntry(entries, 1_000L)?.id)
    }

    @Test
    fun skipsBackedOffEntriesWhilePreservingPerChatFifo() {
        val entries = listOf(
            entry("a1", { copy(chatId = "c1", createdAt = 100L, nextAttemptAt = 5_000L) }),
            entry("a2", { copy(chatId = "c1", createdAt = 200L) }),
            entry("b1", { copy(chatId = "c2", createdAt = 150L) }),
        )
        assertEquals("b1", selectNextOutboxEntry(entries, 1_000L)?.id)
        assertEquals("a1", selectNextOutboxEntry(entries, 1_000L, ignoreBackoff = true)?.id)
        assertEquals("a1", selectNextOutboxEntry(entries, 5_000L)?.id)
        assertEquals(1_000L, nextOutboxWakeAt(entries, 1_000L))
        assertEquals(5_000L, nextOutboxWakeAt(entries.take(2), 1_000L))
        assertEquals(1_000L, nextOutboxWakeAt(listOf(entries[1]), 1_000L))
        assertNull(nextOutboxWakeAt(listOf(entry("x", { copy(status = OutboxStatus.Failed) })), 1_000L))
    }

    @Test
    fun doesNotSelectPausedFailedSendingUploadingOrSent() {
        val entries = listOf(
            entry("a", { copy(chatId = "c1", status = OutboxStatus.PausedLocked) }),
            entry("b", { copy(chatId = "c2", status = OutboxStatus.Failed) }),
            entry("c", { copy(chatId = "c3", status = OutboxStatus.Sending) }),
            entry("d", { copy(chatId = "c4", status = OutboxStatus.Uploading) }),
            entry("e", { copy(chatId = "c5", status = OutboxStatus.Sent) }),
            entry("f", { copy(chatId = "c6", status = OutboxStatus.Queued, createdAt = 200L) }),
        )
        assertEquals("f", selectNextOutboxEntry(entries, 1_000L)?.id)
    }

    @Test
    fun strictPerChatFifoBlocksBehindFailedOrPausedHead() {
        val entries = listOf(
            entry("paused-head", { copy(chatId = "c1", status = OutboxStatus.PausedLocked, createdAt = 100L) }),
            entry("behind-paused", { copy(chatId = "c1", createdAt = 200L) }),
            entry("failed-head", { copy(chatId = "c2", status = OutboxStatus.Failed, createdAt = 110L) }),
            entry("behind-failed", { copy(chatId = "c2", createdAt = 210L) }),
            entry("sending-head", { copy(chatId = "c3", status = OutboxStatus.Sending, createdAt = 120L) }),
            entry("behind-sending", { copy(chatId = "c3", createdAt = 220L) }),
            entry("other-chat", { copy(chatId = "c4", createdAt = 300L) }),
        )
        assertEquals("other-chat", selectNextOutboxEntry(entries, 1_000L)?.id)
        assertEquals("other-chat", selectNextOutboxEntry(entries, 1_000L, ignoreBackoff = true)?.id)
        val withoutOther = entries.filter { it.id != "other-chat" }
        assertNull(selectNextOutboxEntry(withoutOther, 1_000L, ignoreBackoff = true))
        assertNull(nextOutboxWakeAt(withoutOther, 1_000L))
        val backedOff = listOf(
            entry("head", { copy(chatId = "c1", createdAt = 100L, nextAttemptAt = 5_000L) }),
            entry("tail", { copy(chatId = "c1", createdAt = 200L) }),
            entry("other", { copy(chatId = "c2", createdAt = 150L) }),
        )
        assertEquals("other", selectNextOutboxEntry(backedOff, 1_000L)?.id)
        assertNull(selectNextOutboxEntry(backedOff.take(2), 1_000L))
        assertEquals("head", selectNextOutboxEntry(backedOff.take(2), 1_000L, ignoreBackoff = true)?.id)
    }

    @Test
    fun resetsStaleUploadingAndSendingOnBoot() {
        val entries = listOf(
            entry("a", { copy(status = OutboxStatus.Uploading) }),
            entry("b", { copy(status = OutboxStatus.Sending, nextAttemptAt = 9_000L) }),
            entry("c", { copy(status = OutboxStatus.Failed) }),
            entry("d", { copy(status = OutboxStatus.PausedLocked) }),
        )
        val reset = resetStaleOutboxEntries(entries)
        assertEquals(OutboxStatus.Queued, reset[0].status)
        assertEquals(OutboxStatus.Queued, reset[1].status)
        assertNull(reset[1].nextAttemptAt)
        assertEquals(OutboxStatus.Failed, reset[2].status)
        assertEquals(OutboxStatus.PausedLocked, reset[3].status)
        assertSame(reset, resetStaleOutboxEntries(reset))
    }

    @Test
    fun pausesOnLockAndResumesPausedOnUnlock() {
        val paused = pauseOutboxEntries(
            listOf(
                entry("a"),
                entry("b", { copy(status = OutboxStatus.Uploading) }),
                entry("c", { copy(status = OutboxStatus.Sending) }),
                entry("d", { copy(status = OutboxStatus.Failed) }),
                entry("e", { copy(status = OutboxStatus.PausedLocked) }),
            ),
        )
        assertEquals(
            listOf(
                OutboxStatus.PausedLocked,
                OutboxStatus.PausedLocked,
                OutboxStatus.PausedLocked,
                OutboxStatus.Failed,
                OutboxStatus.PausedLocked,
            ),
            paused.map { it.status },
        )
        assertTrue(paused.all { it.nextAttemptAt == null })
        val resumed = resumePausedOutboxEntries(paused)
        assertEquals(
            listOf(
                OutboxStatus.Queued,
                OutboxStatus.Queued,
                OutboxStatus.Queued,
                OutboxStatus.Failed,
                OutboxStatus.Queued,
            ),
            resumed.map { it.status },
        )
    }

    @Test
    fun marksTransitionsAndEditsMedia() {
        var entries = listOf(entry("a"))
        entries = markOutboxUploading(entries, "a")
        assertEquals(OutboxStatus.Uploading, entries[0].status)
        entries = markOutboxSending(entries, "a")
        assertEquals(OutboxStatus.Sending, entries[0].status)
        entries = markOutboxSent(entries, "a")
        assertEquals(OutboxStatus.Sent, entries[0].status)
        entries = markOutboxFailed(
            listOf(entry("b")),
            "b",
            mapOf("status" to 413, "code" to "payload_too_large"),
        )
        assertEquals(OutboxStatus.Failed, entries[0].status)
        assertTrue(!entries[0].lastError.isNullOrEmpty())
        entries = markOutboxPaused(entries, "b")
        assertEquals(OutboxStatus.PausedLocked, entries[0].status)
        entries = requeueFailedOutboxEntry(
            listOf(entry("c", { copy(status = OutboxStatus.Failed, attempts = 4) })),
            "c",
        )
        assertEquals(OutboxStatus.Queued, entries[0].status)
        assertEquals(0, entries[0].attempts)
        assertNull(entries[0].lastError)
        assertNull(entries[0].nextAttemptAt)
        entries = updateOutboxMedia(
            listOf(
                entry("d", {
                    copy(media = listOf(
                        OutboxMedia(
                            fileName = "a.jpg",
                            mime = "image/jpeg",
                            localUri = "file:///a.jpg",
                            kind = "image",
                        ),
                    ))
                }),
            ),
            "d",
            0,
            { it.copy(uploadedMediaId = "m9") },
        )
        assertEquals("m9", entries[0].media[0].uploadedMediaId)
        assertEquals("d", findOutboxEntryByClientId(entries, "client-d")?.id)
    }

    @Test
    fun enforcesQuotaAndDerivesCounts() {
        val many = List(OUTBOX_MAX_ENTRIES) { entry("e$it") }
        assertEquals(OutboxQuotaReason.Entries, checkOutboxQuota(many, 1, 0))
        assertEquals(
            OutboxQuotaReason.Bytes,
            checkOutboxQuota(
                listOf(
                    entry("big", {
                        copy(media = listOf(
                            OutboxMedia(
                                fileName = "a",
                                mime = "",
                                localUri = "",
                                kind = "video",
                                sizeBytes = OUTBOX_MAX_BYTES - 1,
                            ),
                        ))
                    }),
                ),
                1,
                2L,
            ),
        )
        assertNull(checkOutboxQuota(emptyList(), 1, 10L))
        val quota = enqueueOutboxEntry(
            many,
            OutboxEntryInput(
                userId = "u1",
                chatId = "c1",
                body = OutboxMessageBody(clientId = "x", text = "x"),
            ),
        )
        assertEquals(OutboxQuotaReason.Entries, quota.reason)
        assertNull(quota.entry)
        val counts = outboxCounts(
            listOf(
                entry("a"),
                entry("b", { copy(status = OutboxStatus.Uploading) }),
                entry("c", { copy(status = OutboxStatus.Sending) }),
                entry("d", { copy(status = OutboxStatus.PausedLocked) }),
                entry("e", { copy(status = OutboxStatus.Failed) }),
                entry("f", { copy(status = OutboxStatus.Sent) }),
            ),
        )
        assertEquals(6, counts.total)
        assertEquals(1, counts.queued)
        assertEquals(1, counts.uploading)
        assertEquals(1, counts.sending)
        assertEquals(3, counts.pending)
        assertEquals(1, counts.paused)
        assertEquals(1, counts.failed)
        assertEquals(1, counts.sent)
    }

    @Test
    fun roundTripsLocalMediaMarkers() {
        val marker = encodeOutboxLocalMediaMarker(
            OutboxLocalMediaMarker(
                uri = "cache://shot.png",
                name = "shot.png",
                mime = "image/png",
                kind = "image",
                viewOnce = true,
                width = 1200,
                height = 800,
                size = 321L,
            ),
        )
        assertTrue(isOutboxLocalMediaMarker(marker))
        assertEquals(
            OutboxLocalMediaMarker(
                uri = "cache://shot.png",
                name = "shot.png",
                mime = "image/png",
                kind = "image",
                viewOnce = true,
                width = 1200,
                height = 800,
                size = 321L,
            ),
            decodeOutboxLocalMediaMarker(marker),
        )
        val voice = encodeOutboxLocalMediaMarker(
            OutboxLocalMediaMarker(
                uri = "cache://voice.m4a",
                name = "voice.m4a",
                mime = "audio/mp4",
                kind = "audio",
                voiceNote = true,
                durationMs = 4200L,
            ),
        )
        val decodedVoice = decodeOutboxLocalMediaMarker(voice)!!
        assertEquals("audio", decodedVoice.kind)
        assertTrue(decodedVoice.voiceNote)
        assertEquals(4200L, decodedVoice.durationMs)
    }

    @Test
    fun decodesLegacyLocalMediaMarkerWithFallbackKind() {
        val decoded = decodeOutboxLocalMediaMarker(
            "local-media:cache:///shot.png",
            OutboxLocalMediaMarkerFallback(kind = "video", viewOnce = true),
        )!!
        assertEquals("cache:///shot.png", decoded.uri)
        assertEquals("shot.png", decoded.name)
        assertEquals("image/png", decoded.mime)
        assertEquals("video", decoded.kind)
        assertTrue(decoded.viewOnce)
        assertFalse(isOutboxLocalMediaMarker("outbox:cid-1"))
        assertNull(decodeOutboxLocalMediaMarker(null))
        assertEquals("{bad json", decodeOutboxLocalMediaMarker("local-media:{bad json")?.uri)
    }

    @Test
    fun parsesServerSendErrorFromRawMetadata() {
        assertEquals(
            dev.ppipac.spike.data.ServerSendError("bridge_unavailable", "the bridge is down"),
            parseServerSendError(
                message(
                    rawMetadata = mapOf(
                        "send_error" to mapOf(
                            "code" to "Bridge_Unavailable",
                            "message" to "the bridge is down",
                            "at" to "x",
                        ),
                    ),
                ),
            ),
        )
        assertEquals(
            dev.ppipac.spike.data.ServerSendError("send_failed", "send_failed"),
            parseServerSendError(
                message(rawMetadata = mapOf("send_error" to mapOf("message" to "  "))),
            ),
        )
        assertNull(parseServerSendError(message(rawMetadata = null)))
    }
}
