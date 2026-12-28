package dev.ppipac.spike

import dev.ppipac.spike.data.CacheFile
import dev.ppipac.spike.data.CacheStore
import dev.ppipac.spike.data.CachedWorkspace
import dev.ppipac.spike.data.Chat
import dev.ppipac.spike.data.MediaUnavailableMeta
import dev.ppipac.spike.data.Message
import dev.ppipac.spike.data.MediaRef
import dev.ppipac.spike.data.MessageCache
import dev.ppipac.spike.data.NotificationLevel
import dev.ppipac.spike.data.MessageRead
import dev.ppipac.spike.data.MessageReadNotice
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** The version, age and escaping rules in `lib/query.ts` and `message-cache.ts`. */
class MessageCacheTest {

    @get:Rule
    val folder = TemporaryFolder()

    private val now = 1_766_000_000_000L

    private fun chat(
        id: String = "chat-1",
        title: String = "Ada",
        preview: String? = "hello",
        lastMessageId: String? = "m-2",
        lastDirection: String? = "incoming",
        lastStatus: String? = null,
        muted: Boolean = false,
        lastMessageClientId: String? = null,
    ) = Chat(
        id = id,
        title = title,
        kind = "direct",
        unreadCount = 2,
        muted = muted,
        lastMessageAt = "2026-12-14T09:00:00Z",
        preview = preview,
        lastMessageId = lastMessageId,
        lastDirection = lastDirection,
        lastStatus = lastStatus,
        lastMessageTimestamp = "2026-12-14T09:00:00Z",
        lastMessageClientId = lastMessageClientId,
    )

    private fun message(
        id: String = "m-1",
        chatId: String = "chat-1",
        text: String? = "hello",
        status: String = "read",
        media: MediaRef? = null,
        viewOnce: Boolean = false,
        viewedAt: String? = null,
        mediaUnavailable: MediaUnavailableMeta? = null,
        reads: List<MessageRead> = emptyList(),
        direction: String = "incoming",
        timestamp: String = "2026-12-14T09:00:00Z",
        clientId: String? = null,
        pending: Boolean = false,
        failed: Boolean = false,
    ) = Message(
        id = id,
        chatId = chatId,
        senderId = "u-1",
        senderName = "Ada",
        direction = direction,
        kind = if (media != null) media.kind else "text",
        text = text,
        timestamp = timestamp,
        status = status,
        deleted = false,
        media = media,
        viewOnce = viewOnce,
        viewedAt = viewedAt,
        mediaUnavailable = mediaUnavailable,
        reads = reads,
        pending = pending,
        failed = failed,
        clientId = clientId,
    )

    private fun outgoing(
        id: String,
        clientId: String? = null,
        text: String? = "hello",
        status: String = "pending",
        timestamp: String = "2026-12-20T10:00:00.000Z",
        pending: Boolean = id.startsWith("local:"),
        failed: Boolean = false,
        media: MediaRef? = null,
    ) = Message(
        id = id,
        chatId = "chat-1",
        senderId = "u-1",
        senderName = "Ada",
        direction = "outgoing",
        kind = if (media != null) media.kind else "text",
        text = text,
        timestamp = timestamp,
        status = status,
        deleted = false,
        media = media,
        pending = pending,
        failed = failed,
        clientId = clientId,
    )

    @Test
    fun aReceiptOnlyPromotesTicksForward() {
        assertEquals("sent", MessageCache.applyReceipt("pending", "sent"))
        assertEquals("read", MessageCache.applyReceipt("delivered", "read"))
        assertEquals("read", MessageCache.applyReceipt("read", "delivered"))
    }

    @Test
    fun aRejectionOverridesAnOptimisticTick() {
        assertEquals("failed", MessageCache.applyReceipt("read", "failed"))
        assertEquals("failed", MessageCache.applyReceipt("sent", "failed"))
        assertEquals("failed", MessageCache.applyReceipt("failed", "failed"))
    }

    @Test
    fun aLaterAckRecoversAFailedRow() {
        assertEquals("sent", MessageCache.applyReceipt("failed", "sent"))
        assertEquals("delivered", MessageCache.applyReceipt("failed", "delivered"))
        assertEquals("read", MessageCache.applyReceipt("failed", "read"))
    }

    @Test
    fun aStalePendingEchoKeepsTheRejection() {
        assertEquals("failed", MessageCache.applyReceipt("failed", "pending"))
    }

    @Test
    fun anUnknownStatusRanksLikePending() {
        assertEquals("pending", MessageCache.applyReceipt("pending", "weird"))
        assertEquals("weird", MessageCache.applyReceipt("weird", "pending"))
    }

    @Test
    fun aReceiptPatchesTheInboxPreviewForwardOnly() {
        val row = chat(lastStatus = "sent")
        assertEquals(
            "read",
            MessageCache.applyReceiptToChats(listOf(row), "chat-1", setOf("m-2"), "read").single().lastStatus,
        )
        val read = row.copy(lastStatus = "read")
        assertEquals(
            "read",
            MessageCache.applyReceiptToChats(listOf(read), "chat-1", setOf("m-2"), "delivered").single().lastStatus,
        )
    }

    @Test
    fun aReceiptLeavesOtherRowsAndMessagesAlone() {
        val row = chat(lastStatus = "sent")
        assertEquals(
            listOf(row),
            MessageCache.applyReceiptToChats(listOf(row), "chat-1", setOf("m-1"), "read"),
        )
        assertEquals(
            listOf(row),
            MessageCache.applyReceiptToChats(listOf(row), "chat-2", setOf("m-2"), "read"),
        )
        val other = chat(id = "chat-2", lastStatus = "sent")
        assertEquals(
            listOf(row, other),
            MessageCache.applyReceiptToChats(listOf(row, other), "chat-1", setOf("m-2"), "sent"),
        )
    }

    @Test
    fun aReaderNoticeMergesOldestFirst() {
        val merged = MessageCache.applyReceiptReaders(
            listOf(message()),
            listOf(
                MessageReadNotice("m-1", MessageRead("b@s.whatsapp.net", "B", "2026-12-14T09:02:00Z")),
                MessageReadNotice("m-1", MessageRead("a@s.whatsapp.net", "A", "2026-12-14T09:01:00Z")),
            ),
        ).single()
        assertEquals(listOf("a@s.whatsapp.net", "b@s.whatsapp.net"), merged.reads.map { it.remoteId })
    }

    @Test
    fun anOlderReaderReplayIsIgnoredAndANewerOneReplaces() {
        val existing = message(reads = listOf(MessageRead("a@s.whatsapp.net", "Ada", "2026-12-14T09:05:00Z")))
        val older = MessageCache.applyReceiptReaders(
            listOf(existing),
            listOf(MessageReadNotice("m-1", MessageRead("a@s.whatsapp.net", "Old", "2026-12-14T09:00:00Z"))),
        )
        assertEquals(existing, older.single())
        val newer = MessageCache.applyReceiptReaders(
            listOf(existing),
            listOf(MessageReadNotice("m-1", MessageRead("a@s.whatsapp.net", "New", "2026-12-14T09:06:00Z"))),
        )
        assertEquals("New", newer.single().reads.single().name)
    }

    @Test
    fun readerNoticesLeaveOtherMessagesAlone() {
        val messages = listOf(message())
        assertSame(messages, MessageCache.applyReceiptReaders(messages, emptyList()))
        assertSame(
            messages,
            MessageCache.applyReceiptReaders(
                messages,
                listOf(MessageReadNotice("m-2", MessageRead("a@s.whatsapp.net", "Ada", "2026-12-14T09:05:00Z"))),
            ),
        )
    }

    @Test
    fun readerNoticesMergeOnAnyNonEmptyReceipt() {
        val notices = listOf(
            MessageReadNotice("m-1", MessageRead("a@s.whatsapp.net", "Ada", "2026-12-14T09:05:00Z")),
        )
        val messages = listOf(message())
        assertSame(messages, MessageCache.applyReceiptEventReaders(messages, emptyList()))
        for (status in listOf("read", "delivered", "sent", "failed")) {
            val merged = MessageCache.applyReceiptEventReaders(messages, notices).single()
            assertEquals(listOf("a@s.whatsapp.net"), merged.reads.map { it.remoteId })
        }
        // A receipt event no longer takes a status: promotion stays in applyReceipt.
        assertEquals("delivered", MessageCache.applyReceipt("sent", "delivered"))
    }

    @Test
    fun partialDeliveredReadersKeepNamesAndSortOldestFirst() {
        val messages = listOf(message(status = "delivered"))
        val notices = listOf(
            MessageReadNotice("m-1", MessageRead("222@lid", "Adam", "2026-12-11T16:36:00.000Z")),
            MessageReadNotice("m-1", MessageRead("111@s.whatsapp.net", "Ina", "2026-12-11T16:35:30.000Z")),
            MessageReadNotice("m-1", MessageRead("222@lid", null, "2026-12-11T16:37:00.000Z")),
        )
        val merged = MessageCache.applyReceiptReaders(messages, notices).single()
        assertEquals("delivered", merged.status)
        assertEquals(listOf("111@s.whatsapp.net", "222@lid"), merged.reads.map { it.remoteId })
        assertEquals("Adam", merged.reads[1].name)
        assertEquals("2026-12-11T16:37:00.000Z", merged.reads[1].readAt)
    }

    @Test
    fun receiptReadersSkipBlankIdsAndFillMissingNames() {
        val existing = listOf(
            message(reads = listOf(MessageRead("a@s.whatsapp.net", null, "2026-12-14T09:06:00Z"))),
        )
        val merged = MessageCache.applyReceiptReaders(
            existing,
            listOf(
                MessageReadNotice("m-1", MessageRead("  ", "Blank", "2026-12-14T09:07:00Z")),
                MessageReadNotice("m-1", MessageRead(" a@s.whatsapp.net ", "Ada", "2026-12-14T09:05:00Z")),
            ),
        ).single()
        assertEquals(1, merged.reads.size)
        assertEquals("a@s.whatsapp.net", merged.reads.single().remoteId)
        assertEquals("Ada", merged.reads.single().name)
        assertEquals("2026-12-14T09:06:00Z", merged.reads.single().readAt)
    }

    @Test
    fun savedSnapshotUnionsReadersInsteadOfDroppingThem() {
        val live = message(
            id = "m-1",
            status = "delivered",
            reads = listOf(
                MessageRead("b@s.whatsapp.net", "B", "2026-12-14T09:06:00Z"),
                MessageRead("a@s.whatsapp.net", "Ada", "2026-12-14T09:05:00Z"),
            ),
        )
        val stale = message(id = "m-1", status = "sent", reads = emptyList())
        val merged = MessageCache.insertMessage(listOf(live), stale).single()
        assertEquals("delivered", merged.status)
        assertEquals(listOf("a@s.whatsapp.net", "b@s.whatsapp.net"), merged.reads.map { it.remoteId })
        assertEquals("Ada", merged.reads.first().name)
    }

    @Test
    fun savedSnapshotMergesNewestReaderAndPreservesName() {
        val live = message(
            id = "m-1",
            reads = listOf(MessageRead("a@s.whatsapp.net", "Ada", "2026-12-14T09:05:00Z")),
        )
        val incoming = message(
            id = "m-1",
            reads = listOf(
                MessageRead("a@s.whatsapp.net", null, "2026-12-14T09:07:00Z"),
                MessageRead("c@s.whatsapp.net", "C", "2026-12-14T09:06:00Z"),
            ),
        )
        val merged = MessageCache.insertMessage(listOf(live), incoming).single()
        assertEquals(listOf("c@s.whatsapp.net", "a@s.whatsapp.net"), merged.reads.map { it.remoteId })
        val a = merged.reads.first { it.remoteId == "a@s.whatsapp.net" }
        assertEquals("Ada", a.name)
        assertEquals("2026-12-14T09:07:00Z", a.readAt)
    }

    @Test
    fun readersAreCappedAtAHundred() {
        val notices = (0 until 120).map {
            MessageReadNotice("m-1", MessageRead("u$it@s.whatsapp.net", null, "2026-12-14T09:00:00Z"))
        }
        val merged = MessageCache.applyReceiptReaders(listOf(message()), notices).single()
        assertEquals(MessageCache.MAX_READERS, merged.reads.size)
        assertEquals("u0@s.whatsapp.net", merged.reads.first().remoteId)
    }

    @Test
    fun readerRowsSurviveTheCache() {
        val readers = listOf(
            MessageRead("a@s.whatsapp.net", "Ada", "2026-12-14T09:05:00Z"),
            MessageRead("b@lid", null, "2026-12-14T09:06:00Z"),
        )
        val cache = CachedWorkspace(
            savedAt = now,
            chats = listOf(chat()),
            messages = mapOf("chat-1" to listOf(message(reads = readers))),
        )
        val decoded = MessageCache.decode(MessageCache.encode(cache), now)
        assertEquals(readers, decoded!!.messages.getValue("chat-1").single().reads)
    }

    @Test
    fun aRejectedStatusSurvivesTheCache() {
        val cache = CachedWorkspace(
            savedAt = now,
            chats = listOf(chat()),
            messages = mapOf("chat-1" to listOf(message(status = "failed"))),
        )
        val decoded = MessageCache.decode(MessageCache.encode(cache), now)
        assertEquals("failed", decoded!!.messages.getValue("chat-1").single().status)
    }

    @Test
    fun aFailedLocalRowDecodesAsRetryable() {
        val cache = CachedWorkspace(
            savedAt = now,
            chats = listOf(chat()),
            messages = mapOf(
                "chat-1" to listOf(
                    message(
                        id = "local:1:2",
                        status = "failed",
                        clientId = "cid-1",
                        pending = false,
                        failed = true,
                    ),
                ),
            ),
        )
        val decoded = MessageCache.decode(MessageCache.encode(cache), now)
            ?.messages?.getValue("chat-1")?.single()
        assertEquals("failed", decoded?.status)
        assertTrue(decoded?.failed == true)
        assertFalse(decoded?.pending == true)
    }

    @Test
    fun aServerRowWithFailedStatusDecodesWithoutTryAgain() {
        val cache = CachedWorkspace(
            savedAt = now,
            chats = listOf(chat()),
            messages = mapOf(
                "chat-1" to listOf(message(id = "server-1", status = "failed", failed = true)),
            ),
        )
        val decoded = MessageCache.decode(MessageCache.encode(cache), now)
            ?.messages?.getValue("chat-1")?.single()
        assertEquals("failed", decoded?.status)
        assertFalse(decoded?.failed == true)
    }

    @Test
    fun failedAndRetryPatchesCarryThePersistedStatus() {
        val pending = outgoing("local:1:2", clientId = "cid-1")
        val failed = MessageCache.markFailed(pending)
        assertEquals("failed", failed.status)
        assertFalse(failed.pending)
        assertTrue(failed.failed)
        val retrying = MessageCache.markRetrying(failed)
        assertEquals("pending", retrying.status)
        assertTrue(retrying.pending)
        assertFalse(retrying.failed)
        assertTrue(MessageCache.isRetryableFailed(failed.id, failed.status))
        assertFalse(MessageCache.isRetryableFailed("server-1", "failed"))
    }

    @Test
    fun aMissingAttachmentReasonSurvivesTheCache() {
        val cache = CachedWorkspace(
            savedAt = now,
            chats = listOf(chat()),
            messages = mapOf(
                "chat-1" to listOf(
                    message(
                        mediaUnavailable = MediaUnavailableMeta(
                            reason = "upload_failed(413)",
                            sizeBytes = 12.0 * 1024 * 1024,
                        ),
                    ),
                ),
            ),
        )
        val decoded = MessageCache.decode(MessageCache.encode(cache), now)
        assertEquals(cache.messages, decoded!!.messages)
    }

    @Test
    fun previewMarksSurviveTheCache() {
        val marked = chat().copy(
            lastKind = "image",
            lastMediaKind = "image",
            lastHasPoll = false,
            lastStatus = "read",
        )
        val cache = CachedWorkspace(savedAt = now, chats = listOf(marked))
        val decoded = MessageCache.decode(MessageCache.encode(cache), now)
        assertEquals(cache, decoded)
    }

    @Test
    fun roundTripsChatsAndMessages() {
        val cache = CachedWorkspace(
            savedAt = now,
            chats = listOf(chat()),
            messages = mapOf("chat-1" to listOf(message("m-1"), message("m-2"))),
        )
        val decoded = MessageCache.decode(MessageCache.encode(cache), now)
        assertEquals(cache, decoded)
    }

    @Test
    fun escapesTabsNewlinesBackslashesAndCarriageReturns() {
        val nasty = "a\tb\nc\\d\re"
        val cache = CachedWorkspace(
            savedAt = now,
            chats = listOf(chat(title = nasty)),
            messages = mapOf(
                "chat-1" to listOf(message(text = nasty), message(id = "m-2", text = null)),
            ),
        )
        val decoded = MessageCache.decode(MessageCache.encode(cache), now)
        assertNotNull(decoded)
        assertEquals(nasty, decoded!!.chats.single().title)
        assertEquals(nasty, decoded.messages.getValue("chat-1").first().text)
        // An absent body is absent after the round trip, not an empty string.
        assertNull(decoded.messages.getValue("chat-1")[1].text)
    }

    @Test
    fun notificationLevelAndMuteDeadlineSurviveTheCache() {
        val mentions = chat().copy(
            notificationLevel = NotificationLevel.Mentions,
            mutedUntil = "2027-01-01T00:00:00Z",
        )
        val none = chat(id = "chat-2").copy(
            muted = true,
            notificationLevel = NotificationLevel.None,
        )
        val cache = CachedWorkspace(savedAt = now, chats = listOf(mentions, none))
        val decoded = MessageCache.decode(MessageCache.encode(cache), now)
        assertNotNull(decoded)
        assertEquals(NotificationLevel.Mentions, decoded!!.chats[0].notificationLevel)
        assertEquals("2027-01-01T00:00:00Z", decoded.chats[0].mutedUntil)
        assertEquals(NotificationLevel.None, decoded.chats[1].notificationLevel)
        assertNull(decoded.chats[1].mutedUntil)
        assertEquals(cache, decoded)
    }

    @Test
    fun anEmptyWorkspaceRoundTrips() {
        val cache = CachedWorkspace(savedAt = now, chats = emptyList(), messages = emptyMap())
        val decoded = MessageCache.decode(MessageCache.encode(cache), now)
        assertEquals(cache, decoded)
    }

    @Test
    fun aDifferentVersionIsDropped() {
        val raw = MessageCache.encode(CachedWorkspace(savedAt = now, chats = listOf(chat())))
            .replaceFirst("\t${MessageCache.VERSION}\t", "\t${MessageCache.VERSION + 1}\t")
        assertNull(MessageCache.decode(raw, now))
    }

    @Test
    fun anAttachmentSurvivesTheRoundTrip() {
        val media = MediaRef(
            id = "media-1",
            kind = "document",
            mimeType = "application/pdf",
            fileName = "lease\nagreement.pdf",
            sizeBytes = 51_200,
            width = null,
            height = null,
            durationMs = null,
            thumbnailAvailable = false,
            viewOnce = false,
        )
        val cache = CachedWorkspace(
            savedAt = now,
            chats = listOf(chat()),
            messages = mapOf(
                "chat-1" to listOf(
                    message(id = "m-1", text = null, media = media),
                    message(id = "m-2", text = null, media = media.copy(viewOnce = true), viewOnce = true, viewedAt = "2026-12-14T09:05:00Z"),
                ),
            ),
        )
        val decoded = MessageCache.decode(MessageCache.encode(cache), now)
        assertEquals(cache, decoded)
    }

    @Test
    fun aCacheOlderThanADayIsDropped() {
        val cache = CachedWorkspace(savedAt = now - MessageCache.MAX_AGE_MS - 1, chats = listOf(chat()))
        assertNull(MessageCache.decode(MessageCache.encode(cache), now))
    }

    @Test
    fun aCacheExactlyOneDayOldIsStillUsable() {
        val cache = CachedWorkspace(savedAt = now - MessageCache.MAX_AGE_MS, chats = listOf(chat()))
        assertNotNull(MessageCache.decode(MessageCache.encode(cache), now))
    }

    @Test
    fun garbageAndMalformedLinesAreTolerated() {
        assertNull(MessageCache.decode(null, now))
        assertNull(MessageCache.decode("", now))
        assertNull(MessageCache.decode("not a cache", now))
        assertNull(MessageCache.decode("ppipac-cache\t${MessageCache.VERSION}\tnot-a-time", now))

        val raw = "ppipac-cache\t${MessageCache.VERSION}\t$now\n" +
            "c\tonly-one-field\n" +
            "m\tonly-one-field\n" +
            "z\tunknown\n" +
            MessageCache.encode(CachedWorkspace(savedAt = now, chats = listOf(chat()))).lineSequence()
                .drop(1)
                .joinToString("\n")
        val decoded = MessageCache.decode(raw, now)
        assertNotNull(decoded)
        assertEquals(1, decoded!!.chats.size)
        assertTrue(decoded.messages.isEmpty())
    }

    @Test
    fun loadClearsACorruptStoreButKeepsAHealthyOne() {
        val corrupt = MemoryStore("ppipac-cache\t1\tnot-a-time\nc\tnope\n")
        assertNull(MessageCache.load(corrupt, now))
        assertTrue(corrupt.cleared)

        val healthy = MemoryStore(
            MessageCache.encode(CachedWorkspace(savedAt = now, chats = listOf(chat()))),
        )
        assertNotNull(MessageCache.load(healthy, now))
        assertFalse(healthy.cleared)
    }

    @Test
    fun theFileStoreRoundTripsAndClears() {
        val file = File(folder.root, "ppipac-query-cache.txt")
        val store = CacheFile(file)
        val cache = CachedWorkspace(savedAt = now, chats = listOf(chat()))

        MessageCache.save(store, cache)
        assertTrue(file.exists())
        assertEquals(cache, MessageCache.load(store, now))

        store.clear()
        assertFalse(file.exists())
        assertNull(MessageCache.load(store, now))
    }

    @Test
    fun aMutedChatDoesNotRevealAnIncomingMessage() {
        val row = chat(muted = true).copy(unreadCount = 3)
        val incoming = message(id = "m-new", text = "new text", timestamp = "2026-12-14T10:00:00Z")
        val next = MessageCache.applyMessageToChats(listOf(row), incoming, null).single()
        assertEquals(3, next.unreadCount)
        assertEquals("hello", next.preview)
        assertEquals("m-2", next.lastMessageId)
        // RN still moves the chat's activity stamp when the message is newest.
        assertEquals("2026-12-14T10:00:00Z", next.lastMessageAt)
        // The last-message facts stay as they were, including its own stamp.
        assertEquals("2026-12-14T09:00:00Z", next.lastMessageTimestamp)
    }

    @Test
    fun anUnmutedChatBumpsUnreadAndPreview() {
        val incoming = message(id = "m-new", text = "new text", timestamp = "2026-12-14T10:00:00Z")
        val next = MessageCache.applyMessageToChats(listOf(chat()), incoming, null).single()
        assertEquals(3, next.unreadCount)
        assertEquals("new text", next.preview)
        assertEquals("m-new", next.lastMessageId)
        assertEquals("2026-12-14T10:00:00Z", next.lastMessageAt)
        assertEquals("2026-12-14T10:00:00Z", next.lastMessageTimestamp)
    }

    @Test
    fun aReplayedMessageIsNotCountedTwice() {
        val incoming = message(id = "m-new", text = "new text", timestamp = "2026-12-14T10:00:00Z")
        val once = MessageCache.applyMessageToChats(listOf(chat()), incoming, null)
        assertEquals(3, once.single().unreadCount)
        val twice = MessageCache.applyMessageToChats(once, incoming, null)
        assertEquals(3, twice.single().unreadCount)
        assertEquals("m-new", twice.single().lastMessageId)
    }

    @Test
    fun anIncomingMessageForTheOpenChatDoesNotBumpUnread() {
        val row = chat().copy(unreadCount = 0)
        val incoming = message(id = "m-new", text = "new text", timestamp = "2026-12-14T10:00:00Z")
        val next = MessageCache.applyMessageToChats(listOf(row), incoming, "chat-1").single()
        assertEquals(0, next.unreadCount)
        assertEquals("new text", next.preview)
        assertEquals("m-new", next.lastMessageId)
    }

    @Test
    fun anOutgoingMessageDoesNotBumpUnread() {
        val outgoing = message(
            id = "m-new",
            text = "mine",
            direction = "outgoing",
            timestamp = "2026-12-14T10:00:00Z",
        )
        val next = MessageCache.applyMessageToChats(listOf(chat()), outgoing, null).single()
        assertEquals(2, next.unreadCount)
        assertEquals("mine", next.preview)
    }

    @Test
    fun anOlderMessageLeavesThePreviewAndUnreadAlone() {
        val row = chat()
        val older = message(id = "m-0", text = "old", timestamp = "2026-12-14T08:00:00Z")
        assertEquals(row, MessageCache.applyMessageToChats(listOf(row), older, null).single())
    }

    @Test
    fun anUnknownChatIsIgnored() {
        val rows = listOf(chat())
        assertSame(rows, MessageCache.applyMessageToChats(rows, message(chatId = "chat-2"), null))
    }

    @Test
    fun aClientIdSurvivesTheCacheWithThePageBoundary() {
        val cache = CachedWorkspace(
            savedAt = now,
            chats = listOf(chat(lastMessageId = "server-1", lastMessageClientId = "cid-1")),
            messages = mapOf(
                "chat-1" to listOf(message(id = "server-1", clientId = "cid-1")),
            ),
            newestPageOldest = mapOf("chat-1" to 1_766_000_000_000L),
        )
        val decoded = MessageCache.decode(MessageCache.encode(cache), now)
        assertEquals(cache, decoded)
    }

    @Test
    fun aBlankClientIdIsNotAKey() {
        assertNull(MessageCache.messageClientId("   "))
        assertNull(MessageCache.messageClientId(""))
        assertEquals("local:1", MessageCache.messageKey(
            outgoing("local:1", clientId = "  "),
        ))
        assertEquals("cid-1", MessageCache.messageKey(outgoing("local:1", clientId = "cid-1")))
    }

    @Test
    fun aGeneratedClientIdIsAUuid() {
        val id = MessageCache.createClientId()
        assertTrue(
            id.matches(
                Regex("[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"),
            ),
        )
    }

    @Test
    fun anOptimisticRowReconcilesWithItsSavedEchoByClientId() {
        val temp = outgoing("local:1:2", clientId = "cid-1", text = "hi")
        val saved = outgoing("server-1", clientId = "cid-1", status = "sent", text = "hi")
        var rows = MessageCache.insertMessage(emptyList(), temp)
        rows = MessageCache.insertMessage(rows, saved)
        rows = MessageCache.insertMessage(rows, saved)
        assertEquals(1, rows.size)
        assertEquals("server-1", rows.single().id)
        assertEquals("cid-1", rows.single().clientId)
        assertEquals("sent", rows.single().status)
        assertFalse(rows.single().pending)
        assertEquals("cid-1", MessageCache.messageKey(rows.single()))
    }

    @Test
    fun httpAndWsPayloadsConvergeInEitherOrder() {
        val temp = outgoing("local:1:2", clientId = "cid-1")
        val ws = outgoing("server-1", clientId = "cid-1", status = "pending", text = "hello")
        val http = outgoing("server-1", clientId = "cid-1", status = "sent", text = "hello edited")
        var rows = MessageCache.insertMessage(emptyList(), temp)
        rows = MessageCache.insertMessage(rows, ws)
        assertEquals(1, rows.size)
        rows = MessageCache.replaceOptimistic(rows, temp.id, http)
        assertEquals(1, rows.size)
        assertEquals("sent", rows.single().status)
        assertEquals("hello edited", rows.single().text)
        rows = MessageCache.insertMessage(rows, ws)
        rows = MessageCache.replaceOptimistic(rows, temp.id, http)
        assertEquals(1, rows.size)
        assertEquals("sent", rows.single().status)
        assertEquals("hello edited", rows.single().text)
    }

    @Test
    fun aStaleEchoDoesNotRegressANewerReceipt() {
        val sent = outgoing("server-1", clientId = "cid-1", status = "read")
        val stale = outgoing("server-1", clientId = "cid-1", status = "pending")
        val row = MessageCache.insertMessage(listOf(sent), stale).single()
        assertEquals("read", row.status)
        assertEquals("cid-1", row.clientId)
    }

    @Test
    fun anOlderServerMatchesByContentInsideTheWindow() {
        val temp = outgoing(
            "local:1:2",
            clientId = "cid-1",
            text = "hello",
            timestamp = "2026-12-20T10:00:00.000Z",
        )
        val echo = outgoing(
            "server-1",
            status = "sent",
            text = "hello",
            timestamp = "2026-12-20T10:00:02.000Z",
            pending = false,
        )
        val reconciled = MessageCache.insertMessage(listOf(temp), echo)
        assertEquals(1, reconciled.size)
        assertEquals("server-1", reconciled.single().id)
        // replaceOptimistic keeps the temp client id even if the server omitted it.
        val saved = MessageCache.replaceOptimistic(listOf(temp), temp.id, echo)
        assertEquals(1, saved.size)
        assertEquals("cid-1", saved.single().clientId)
    }

    @Test
    fun aStaleOutgoingEchoOutsideTheWindowStaysSeparate() {
        val temp = outgoing(
            "local:1:2",
            clientId = "cid-1",
            timestamp = "2026-12-20T10:00:00.000Z",
        )
        val stale = outgoing(
            "server-1",
            status = "sent",
            text = "hello",
            timestamp = "2026-12-20T10:02:00.000Z",
            pending = false,
        )
        assertEquals(2, MessageCache.insertMessage(listOf(temp), stale).size)
    }

    @Test
    fun aFailedOptimisticRowDoesNotDuplicateItsEcho() {
        val temp = outgoing("local:1:2", clientId = "cid-1", text = "hello")
            .copy(status = "failed", pending = false, failed = true)
        val echo = outgoing(
            "server-1",
            clientId = "cid-1",
            status = "pending",
            text = "hello",
        )
        val rows = MessageCache.insertMessage(listOf(temp), echo)
        assertEquals(1, rows.size)
        assertEquals("server-1", rows.single().id)
        assertEquals("cid-1", rows.single().clientId)
        assertFalse(rows.single().pending)
        assertFalse(rows.single().failed)
    }

    @Test
    fun theChatPreviewFollowsTheOptimisticIdToTheSavedId() {
        val temp = outgoing(
            "local:1:2",
            clientId = "cid-1",
            text = "hi",
            timestamp = "2026-12-20T10:00:00.000Z",
        )
        val saved = outgoing(
            "server-1",
            clientId = "cid-1",
            status = "sent",
            text = "hi",
            timestamp = "2026-12-20T09:59:59.000Z",
            pending = false,
        )
        val start = MessageCache.applyMessageToChats(
            listOf(chat(lastMessageId = null)),
            temp,
            "chat-1",
        ).single()
        assertEquals("local:1:2", start.lastMessageId)
        assertEquals("cid-1", start.lastMessageClientId)
        val next = MessageCache.applyMessageToChats(listOf(start), saved, "chat-1").single()
        assertEquals("server-1", next.lastMessageId)
        assertEquals("sent", next.lastStatus)
        assertEquals("2026-12-20T09:59:59.000Z", next.lastMessageAt)
        assertEquals(2, next.unreadCount)
    }

    /* ------------------------------------------- first-page preserve rules */

    @Test
    fun aFirstPageKeepsAnInFlightOptimisticSend() {
        // Old, unkeyed and delivered: only the `local:*` id rule keeps it.
        val temp = outgoing(
            "local:1:2",
            clientId = null,
            text = "mine",
            status = "delivered",
            timestamp = "2026-12-20T08:00:00.000Z",
            pending = false,
        )
        val page = listOf(
            outgoing(
                "server-0",
                status = "delivered",
                timestamp = "2026-12-20T09:59:00.000Z",
                pending = false,
            ),
        )
        val merged = MessageCache.preserveOptimisticOnPage(
            existing = listOf(temp),
            page = page,
            olderThanMs = null,
            now = java.time.Instant.parse("2026-12-20T10:00:05.000Z").toEpochMilli(),
        )
        assertEquals(listOf("local:1:2", "server-0"), merged.map { it.id })
    }

    @Test
    fun aFirstPageDropsThePlaceholderWhenThePageHasItsSavedRow() {
        val temp = outgoing("local:1:2", clientId = "cid-1", text = "mine")
        val saved = outgoing(
            "server-1",
            clientId = "cid-1",
            status = "sent",
            text = "mine",
            timestamp = "2026-12-20T10:00:00.000Z",
            pending = false,
        )
        val merged = MessageCache.preserveOptimisticOnPage(
            existing = listOf(temp),
            page = listOf(saved),
            olderThanMs = null,
            now = java.time.Instant.parse("2026-12-20T10:00:05.000Z").toEpochMilli(),
        )
        assertEquals(listOf("server-1"), merged.map { it.id })
    }

    @Test
    fun aFirstPageKeepsAReconciledRowItDoesNotHaveYet() {
        val temp = outgoing("local:1:2", clientId = "cid-1", text = "mine")
        val saved = outgoing(
            "server-1",
            clientId = "cid-1",
            status = "sent",
            text = "mine",
            timestamp = "2026-12-20T10:00:00.000Z",
            pending = false,
        )
        val cached = MessageCache.replaceOptimistic(listOf(temp), temp.id, saved)
        val page = listOf(
            outgoing(
                "server-0",
                status = "delivered",
                timestamp = "2026-12-20T09:59:00.000Z",
                pending = false,
            ),
        )
        val merged = MessageCache.preserveOptimisticOnPage(
            existing = cached,
            page = page,
            olderThanMs = null,
            now = java.time.Instant.parse("2026-12-20T10:00:05.000Z").toEpochMilli(),
        )
        assertEquals(listOf("server-0", "server-1"), merged.map { it.id })
    }

    @Test
    fun aFirstPageDoesNotResurrectAnOldCachedRow() {
        val old = outgoing(
            "server-old",
            status = "delivered",
            timestamp = "2026-12-20T08:00:00.000Z",
            pending = false,
        )
        val page = listOf(
            outgoing(
                "server-0",
                status = "delivered",
                timestamp = "2026-12-20T10:00:00.000Z",
                pending = false,
            ),
        )
        // A boundary before the cached row puts it in the replaced page
        // region, like a row that belonged to the old page 0.
        val boundary = java.time.Instant.parse("2026-12-20T07:00:00.000Z").toEpochMilli()
        val merged = MessageCache.preserveOptimisticOnPage(
            existing = listOf(old),
            page = page,
            olderThanMs = boundary,
            now = java.time.Instant.parse("2026-12-20T10:00:00.000Z").toEpochMilli(),
        )
        assertEquals(listOf("server-0"), merged.map { it.id })
    }

    @Test
    fun aFirstPageKeepsRecentAndPendingRowsThePageLacks() {
        val keyed = outgoing(
            "server-keyed",
            clientId = "cid-keyed",
            status = "delivered",
            timestamp = "2026-12-20T06:00:00.000Z",
            pending = false,
        )
        val plainOld = outgoing(
            "server-plain-old",
            status = "delivered",
            timestamp = "2026-12-20T06:30:00.000Z",
            pending = false,
        )
        val failed = outgoing(
            "server-failed",
            status = "failed",
            timestamp = "2026-12-20T07:00:00.000Z",
            pending = false,
            failed = true,
        )
        val pending = outgoing(
            "server-pending",
            status = "pending",
            timestamp = "2026-12-20T08:00:00.000Z",
            pending = false,
        )
        val recent = outgoing(
            "server-recent",
            status = "delivered",
            timestamp = "2026-12-20T09:58:00.000Z",
            pending = false,
        )
        val page = listOf(
            outgoing(
                "server-0",
                status = "delivered",
                timestamp = "2026-12-20T10:00:00.000Z",
                pending = false,
            ),
        )
        val boundary = java.time.Instant.parse("2026-12-20T05:00:00.000Z").toEpochMilli()
        val merged = MessageCache.preserveOptimisticOnPage(
            existing = listOf(keyed, plainOld, failed, pending, recent),
            page = page,
            olderThanMs = boundary,
            now = java.time.Instant.parse("2026-12-20T10:00:00.000Z").toEpochMilli(),
        )
        assertEquals(
            listOf("server-keyed", "server-failed", "server-pending", "server-recent", "server-0"),
            merged.map { it.id },
        )
    }

    @Test
    fun aFirstPageDoesNotDuplicateARowByClientId() {
        val temp = outgoing("local:1:2", clientId = "cid-1", text = "mine")
        val saved = outgoing(
            "server-1",
            clientId = "cid-1",
            status = "pending",
            text = "mine",
            timestamp = "2026-12-20T10:00:00.000Z",
            pending = false,
        )
        val merged = MessageCache.preserveOptimisticOnPage(
            existing = listOf(temp, saved),
            page = listOf(saved),
            olderThanMs = null,
            now = java.time.Instant.parse("2026-12-20T10:00:05.000Z").toEpochMilli(),
        )
        assertEquals(1, merged.size)
        assertEquals("server-1", merged.single().id)
    }

    @Test
    fun aFirstPageLeavesOlderPagesUntouched() {
        val older = outgoing(
            "server-old",
            status = "delivered",
            timestamp = "2026-12-20T08:00:00.000Z",
            pending = false,
        )
        val page = listOf(
            outgoing(
                "server-0",
                status = "delivered",
                timestamp = "2026-12-20T10:00:00.000Z",
                pending = false,
            ),
        )
        val boundary = java.time.Instant.parse("2026-12-20T09:30:00.000Z").toEpochMilli()
        val merged = MessageCache.preserveOptimisticOnPage(
            existing = listOf(older),
            page = page,
            olderThanMs = boundary,
            now = java.time.Instant.parse("2026-12-20T10:05:00.000Z").toEpochMilli(),
        )
        assertEquals(listOf("server-old", "server-0"), merged.map { it.id })
    }

    @Test
    fun aFirstPageKeepsOneCopyWhenCachedRowsShareAClientIdAtTheBoundary() {
        val saved = outgoing(
            "server-1",
            clientId = "cid-1",
            text = "mine",
            timestamp = "2026-12-20T09:30:00.000Z",
            pending = false,
        )
        val local = outgoing(
            "local:1:2",
            clientId = "cid-1",
            text = "mine",
            timestamp = "2026-12-20T09:30:00.000Z",
        )
        val page = listOf(
            outgoing(
                "server-0",
                status = "delivered",
                timestamp = "2026-12-20T10:00:00.000Z",
                pending = false,
            ),
        )
        val boundary = java.time.Instant.parse("2026-12-20T09:30:00.000Z").toEpochMilli()
        val merged = MessageCache.preserveOptimisticOnPage(
            existing = listOf(saved, local),
            page = page,
            olderThanMs = boundary,
            now = java.time.Instant.parse("2026-12-20T10:00:00.000Z").toEpochMilli(),
        )
        assertEquals(1, merged.count { it.clientId == "cid-1" })
        assertEquals(listOf("server-1", "server-0"), merged.map { it.id })
    }

    @Test
    fun aFirstPageDropsAnOlderLocalRowCoveredByThePagesEcho() {
        val local = outgoing(
            "local:1:2",
            clientId = "cid-1",
            text = "mine",
            timestamp = "2026-12-20T08:00:00.000Z",
        )
        val echo = outgoing(
            "server-1",
            clientId = "cid-1",
            text = "mine",
            status = "sent",
            timestamp = "2026-12-20T10:00:00.000Z",
            pending = false,
        )
        val boundary = java.time.Instant.parse("2026-12-20T09:30:00.000Z").toEpochMilli()
        val merged = MessageCache.preserveOptimisticOnPage(
            existing = listOf(local),
            page = listOf(echo),
            olderThanMs = boundary,
            now = java.time.Instant.parse("2026-12-20T10:00:00.000Z").toEpochMilli(),
        )
        assertEquals(listOf("server-1"), merged.map { it.id })
    }

    @Test
    fun aFirstPageDropsABoundaryTiedRowThePageCovers() {
        val tied = outgoing(
            "server-tied",
            status = "sent",
            text = "old",
            timestamp = "2026-12-20T09:30:00.000Z",
            pending = false,
        )
        val fresher = outgoing(
            "server-tied",
            status = "read",
            text = "new",
            timestamp = "2026-12-20T09:30:00.000Z",
            pending = false,
        )
        val boundary = java.time.Instant.parse("2026-12-20T09:30:00.000Z").toEpochMilli()
        val merged = MessageCache.preserveOptimisticOnPage(
            existing = listOf(tied),
            page = listOf(fresher),
            olderThanMs = boundary,
            now = java.time.Instant.parse("2026-12-20T10:00:00.000Z").toEpochMilli(),
        )
        assertEquals(1, merged.size)
        assertEquals("new", merged.single().text)
        assertEquals("read", merged.single().status)
    }

    @Test
    fun aFirstPageKeepsARowJustBelowTheBoundary() {
        val below = outgoing(
            "server-below",
            status = "delivered",
            timestamp = "2026-12-20T09:29:59.000Z",
            pending = false,
        )
        val above = outgoing(
            "server-above",
            status = "delivered",
            timestamp = "2026-12-20T09:30:01.000Z",
            pending = false,
        )
        val page = listOf(
            outgoing(
                "server-0",
                status = "delivered",
                timestamp = "2026-12-20T10:00:00.000Z",
                pending = false,
            ),
        )
        val boundary = java.time.Instant.parse("2026-12-20T09:30:00.000Z").toEpochMilli()
        val merged = MessageCache.preserveOptimisticOnPage(
            existing = listOf(below, above),
            page = page,
            olderThanMs = boundary,
            now = java.time.Instant.parse("2026-12-20T10:00:00.000Z").toEpochMilli(),
        )
        assertEquals(listOf("server-below", "server-0"), merged.map { it.id })
    }

    @Test
    fun aFirstPageKeepsHistoryOlderThanTheFreshPageWhenNoBoundaryIsStored() {
        val old = outgoing(
            "server-old",
            status = "delivered",
            timestamp = "2026-12-20T08:00:00.000Z",
            pending = false,
        )
        val older = outgoing(
            "server-older",
            status = "delivered",
            timestamp = "2026-12-20T09:00:00.000Z",
            pending = false,
        )
        val page = listOf(
            outgoing(
                "server-0",
                status = "delivered",
                timestamp = "2026-12-20T10:00:00.000Z",
                pending = false,
            ),
        )
        val merged = MessageCache.preserveOptimisticOnPage(
            existing = listOf(old, older),
            page = page,
            olderThanMs = null,
            now = java.time.Instant.parse("2026-12-20T10:00:00.000Z").toEpochMilli(),
        )
        assertEquals(listOf("server-old", "server-older", "server-0"), merged.map { it.id })
    }

    @Test
    fun aFirstPagePreservesOnlyOneCopyWhenCachedRowsShareAClientId() {
        val saved = outgoing(
            "server-1",
            clientId = "cid-1",
            status = "delivered",
            text = "mine",
            timestamp = "2026-12-20T09:00:00.000Z",
            pending = false,
        )
        val local = outgoing("local:1:2", clientId = "cid-1", text = "mine")
        val page = listOf(
            outgoing(
                "server-0",
                status = "delivered",
                timestamp = "2026-12-20T10:00:00.000Z",
                pending = false,
            ),
        )
        val boundary = java.time.Instant.parse("2026-12-20T05:00:00.000Z").toEpochMilli()
        val merged = MessageCache.preserveOptimisticOnPage(
            existing = listOf(saved, local),
            page = page,
            olderThanMs = boundary,
            now = java.time.Instant.parse("2026-12-20T10:00:00.000Z").toEpochMilli(),
        )
        assertEquals(1, merged.count { it.clientId == "cid-1" })
        assertEquals(listOf("server-1", "server-0"), merged.map { it.id })
    }

    @Test
    fun aFirstPageSortsSameTimestampRowsById() {
        val cached = outgoing(
            "server-b",
            clientId = "cid-b",
            status = "delivered",
            timestamp = "2026-12-20T10:00:00.000Z",
            pending = false,
        )
        val page = listOf(
            outgoing(
                "server-c",
                status = "delivered",
                timestamp = "2026-12-20T10:00:00.000Z",
                pending = false,
            ),
            outgoing(
                "server-a",
                status = "delivered",
                timestamp = "2026-12-20T10:00:00.000Z",
                pending = false,
            ),
        )
        val boundary = java.time.Instant.parse("2026-12-20T05:00:00.000Z").toEpochMilli()
        val merged = MessageCache.preserveOptimisticOnPage(
            existing = listOf(cached),
            page = page,
            olderThanMs = boundary,
            now = java.time.Instant.parse("2026-12-20T10:00:00.000Z").toEpochMilli(),
        )
        assertEquals(listOf("server-a", "server-b", "server-c"), merged.map { it.id })
    }

    /* ---------------------------------------------- refresh union rules */

    @Test
    fun aNewestPageRefreshKeepsAReconciledRowItDoesNotHaveYet() {
        val temp = outgoing("local:1:2", clientId = "cid-1", text = "mine")
        val saved = outgoing(
            "server-1",
            clientId = "cid-1",
            status = "sent",
            text = "mine",
            timestamp = "2026-12-20T10:00:00.000Z",
            pending = false,
        )
        val cached = MessageCache.replaceOptimistic(listOf(temp), temp.id, saved)
        val page = listOf(
            outgoing(
                "server-0",
                status = "delivered",
                timestamp = "2026-12-20T09:59:00.000Z",
                pending = false,
            ),
        )
        val merged = MessageCache.mergeNewestPage(
            existing = cached,
            page = page,
        )
        assertEquals(listOf("server-0", "server-1"), merged.map { it.id })
    }

    @Test
    fun aNewestPageRefreshKeepsACachedRowThePageNoLongerCarries() {
        val old = outgoing(
            "server-old",
            status = "delivered",
            timestamp = "2026-12-20T08:00:00.000Z",
            pending = false,
        )
        val page = listOf(
            outgoing(
                "server-0",
                status = "delivered",
                timestamp = "2026-12-20T10:00:00.000Z",
                pending = false,
            ),
        )
        val merged = MessageCache.mergeNewestPage(
            existing = listOf(old),
            page = page,
        )
        assertEquals(listOf("server-old", "server-0"), merged.map { it.id })
    }

    @Test
    fun aNewestPageRefreshDoesNotDuplicateARowByClientId() {
        val temp = outgoing("local:1:2", clientId = "cid-1", text = "mine")
        val saved = outgoing(
            "server-1",
            clientId = "cid-1",
            status = "pending",
            text = "mine",
            timestamp = "2026-12-20T10:00:00.000Z",
            pending = false,
        )
        val merged = MessageCache.mergeNewestPage(
            existing = listOf(temp, saved),
            page = listOf(saved),
        )
        assertEquals(1, merged.size)
        assertEquals("server-1", merged.single().id)
    }

    @Test
    fun aNewestPageRefreshSupersedesItsCachedCopy() {
        val cached = outgoing(
            "server-1",
            status = "sent",
            text = "old",
            timestamp = "2026-12-20T10:00:00.000Z",
            pending = false,
        )
        val page = listOf(
            outgoing(
                "server-1",
                status = "read",
                text = "edited",
                timestamp = "2026-12-20T10:00:00.000Z",
                pending = false,
            ),
        )
        val merged = MessageCache.mergeNewestPage(
            existing = listOf(cached),
            page = page,
        )
        assertEquals(1, merged.size)
        assertEquals("edited", merged.single().text)
        assertEquals("read", merged.single().status)
    }

    @Test
    fun aNewestPageRefreshSortsSameTimestampRowsById() {
        val cached = outgoing(
            "server-b",
            status = "delivered",
            timestamp = "2026-12-20T10:00:00.000Z",
            pending = false,
        )
        val page = listOf(
            outgoing(
                "server-a",
                status = "delivered",
                timestamp = "2026-12-20T10:00:00.000Z",
                pending = false,
            ),
        )
        val merged = MessageCache.mergeNewestPage(existing = listOf(cached), page = page)
        assertEquals(listOf("server-a", "server-b"), merged.map { it.id })
    }

    @Test
    fun unparseableTimestampsStillMatchByContentLikeRn() {
        val temp = outgoing(
            "local:1:2",
            clientId = "cid-1",
            text = "hello",
            timestamp = "not-a-timestamp",
        )
        val badEcho = outgoing(
            "server-1",
            status = "sent",
            text = "hello",
            timestamp = "also-not-a-timestamp",
            pending = false,
        )
        // RN's `timeValue` maps NaN to 0, so two unparseable stamps are 0 ms
        // apart and reconcile by content.
        val matched = MessageCache.insertMessage(listOf(temp), badEcho)
        assertEquals(1, matched.size)
        assertEquals("server-1", matched.single().id)
        // A parseable stamp is far from 0 unless it is within 60 s of the epoch.
        val farEcho = badEcho.copy(timestamp = "2026-12-20T10:00:00.000Z")
        assertEquals(2, MessageCache.insertMessage(listOf(temp), farEcho).size)
        val nearZeroEcho = badEcho.copy(timestamp = "1970-01-01T00:00:10Z")
        assertEquals(1, MessageCache.insertMessage(listOf(temp), nearZeroEcho).size)
    }

    @Test
    fun insertMessageReplacesAnExistingIdInPlace() {
        val existing = listOf(
            message(id = "m1", timestamp = "2026-12-18T09:00:00Z", text = "old"),
            message(id = "m2", timestamp = "2026-12-18T09:01:00Z", text = "second"),
        )
        val next = MessageCache.insertMessage(
            existing,
            message(id = "m1", timestamp = "2026-12-18T09:00:00Z", text = "new"),
        )
        assertEquals(listOf("m1", "m2"), next.map { it.id })
        assertEquals("new", next.first().text)
    }

    @Test
    fun insertMessageAddsANewMessageInChronologicalOrder() {
        val existing = listOf(
            message(id = "m1", timestamp = "2026-12-18T09:00:00Z"),
            message(id = "m3", timestamp = "2026-12-18T09:02:00Z"),
        )
        val next = MessageCache.insertMessage(
            existing,
            message(id = "m2", timestamp = "2026-12-18T09:01:00Z"),
        )
        assertEquals(listOf("m1", "m2", "m3"), next.map { it.id })
    }

    @Test
    fun insertMessageSortsSameTimestampRowsById() {
        val existing = listOf(
            message(id = "server-c", timestamp = "2026-12-18T09:00:00Z"),
            message(id = "server-b", timestamp = "2026-12-18T09:00:00Z"),
        )
        val next = MessageCache.insertMessage(
            existing,
            message(id = "server-a", timestamp = "2026-12-18T09:00:00Z"),
        )
        assertEquals(listOf("server-a", "server-b", "server-c"), next.map { it.id })
    }

    @Test
    fun anOlderPageIsPrependedOldestFirstAndDropsKnownIds() {
        val existing = listOf(
            outgoing(
                "server-4",
                status = "delivered",
                timestamp = "2026-12-20T09:03:00.000Z",
                pending = false,
            ),
        )
        val page = listOf(
            outgoing(
                "server-2b",
                status = "delivered",
                timestamp = "2026-12-20T09:01:00.000Z",
                pending = false,
            ),
            outgoing(
                "server-2a",
                status = "delivered",
                timestamp = "2026-12-20T09:01:00.000Z",
                pending = false,
            ),
            outgoing(
                "server-1",
                status = "delivered",
                timestamp = "2026-12-20T09:00:00.000Z",
                pending = false,
            ),
            outgoing(
                "server-4",
                status = "delivered",
                timestamp = "2026-12-20T09:03:00.000Z",
                pending = false,
            ),
        )
        val merged = MessageCache.prependOlderPage(existing, page)
        assertEquals(
            listOf("server-1", "server-2a", "server-2b", "server-4"),
            merged.map { it.id },
        )
    }

    @Test
    fun aSettledLeftChatPatchesItsLogSnapshotsChatsAndKeepsPageBoundaries() {
        val otherLog = listOf(message(id = "other-1", chatId = "chat-2"))
        val stale = CachedWorkspace(
            savedAt = 1_000L,
            chats = listOf(chat(preview = "old preview")),
            messages = mapOf(
                "chat-1" to listOf(message(id = "m-1")),
                "chat-2" to otherLog,
            ),
            newestPageOldest = mapOf(
                "chat-1" to 1_766_000_000_000L,
                "chat-2" to 1_765_000_000_000L,
            ),
        )
        val patchedLog = listOf(
            message(id = "m-1"),
            message(id = "local:9", status = "failed"),
        )
        val freshChats = listOf(
            chat(preview = "fresh preview").copy(lastMessageId = "local:9"),
        )
        val next = MessageCache.withPatchedLog(
            workspace = stale,
            chats = freshChats,
            chatId = "chat-1",
            messages = patchedLog,
            savedAt = 2_000L,
        )
        assertEquals(2_000L, next.savedAt)
        assertEquals(freshChats, next.chats)
        assertEquals(patchedLog, next.messages.getValue("chat-1"))
        assertEquals(otherLog, next.messages.getValue("chat-2"))
        assertEquals(stale.newestPageOldest, next.newestPageOldest)
    }

    @Test
    fun aSettledChatWithNoCachedLogInsertsItsLog() {
        val patchedLog = listOf(message(id = "local:1", status = "failed"))
        val next = MessageCache.withPatchedLog(
            workspace = null,
            chats = listOf(chat()),
            chatId = "chat-1",
            messages = patchedLog,
            savedAt = 3_000L,
        )
        assertEquals(patchedLog, next.messages.getValue("chat-1"))
        assertTrue(next.newestPageOldest.isEmpty())
        assertEquals(3_000L, next.savedAt)
    }

    @Test
    fun tombstoneHidesLateFailedEchoAndExpires() {
        MessageCache.clearFailedMessageTombstones()
        try {
            val stamp = System.currentTimeMillis()
            val temp = outgoing("local:1:2", clientId = "cid-tombstone", status = "failed")
            MessageCache.tombstoneFailedMessage(temp, stamp)
            assertTrue(MessageCache.isMessageTombstoned(temp, stamp))
            val late = outgoing("server-9", clientId = "cid-tombstone", status = "failed")
            assertEquals(emptyList<Message>(), MessageCache.insertMessage(listOf(temp), late))
            assertEquals(
                listOf("server-other"),
                MessageCache.preserveOptimisticOnPage(
                    existing = listOf(temp),
                    page = listOf(
                        late,
                        outgoing("server-other", status = "sent", text = "x"),
                    ),
                    olderThanMs = null,
                    now = stamp,
                ).map { it.id },
            )
            val chats = listOf(chat().copy(lastMessageId = "local:1:2", lastMessageClientId = "cid-tombstone"))
            assertSame(chats, MessageCache.applyMessageToChats(chats, late, null))
            assertFalse(MessageCache.isMessageTombstoned(late, stamp + MessageCache.DELETED_FAILED_TOMBSTONE_MS))
        } finally {
            MessageCache.clearFailedMessageTombstones()
        }
    }

    @Test
    fun retryEligibilityFollowsOutgoingFailedAndClientIdRules() {
        val saved = outgoing("00000000-0000-0000-0000-000000000001", clientId = "cid-1", status = "failed")
        assertTrue(MessageCache.canRetryMessage(saved))
        assertTrue(MessageCache.canRetryMessage(saved.copy(id = "local:1:2")))
        assertTrue(MessageCache.canRetryMessage(saved.copy(clientId = "  cid  ")))
        assertFalse(MessageCache.canRetryMessage(saved.copy(clientId = null)))
        assertFalse(MessageCache.canRetryMessage(saved.copy(clientId = "   ")))
        assertFalse(MessageCache.canRetryMessage(saved.copy(status = "pending")))
        assertFalse(MessageCache.canRetryMessage(saved.copy(status = "sent")))
        assertFalse(MessageCache.canRetryMessage(saved.copy(direction = "incoming")))
        assertTrue(MessageCache.canRetryMessage(saved.copy(id = "local:1:2", clientId = null)))
        assertFalse(MessageCache.canRetryMessage(saved.copy(clientId = "ppipac:caption:abc")))
        assertFalse(MessageCache.canRetryMessage(saved.copy(clientId = "caption:abc")))
    }

    @Test
    fun withoutDeletedChatsDropsTombstonedIdsKeepingOrder() {
        val rows = listOf(chat(id = "a"), chat(id = "b"), chat(id = "c"))
        assertEquals(listOf("a", "c"), MessageCache.withoutDeletedChats(rows, listOf("b", "gone")).map { it.id })
        assertSame(rows, MessageCache.withoutDeletedChats(rows, null))
        assertSame(rows, MessageCache.withoutDeletedChats(rows, emptyList()))
    }

    @Test
    fun patchMessageInPlaceMatchesClientIdAndRespectsOnlyStatuses() {
        val rows = listOf(
            outgoing("server-1", clientId = "cid-1", status = "failed"),
            outgoing("server-2", clientId = "cid-2", status = "failed"),
        )
        val patched = MessageCache.patchMessageInPlace(
            messages = rows,
            targetId = "server-old",
            targetClientId = "cid-1",
        ) { MessageCache.markRetrying(it) }
        assertEquals("pending", patched[0].status)
        assertEquals("failed", patched[1].status)
        assertSame(
            rows,
            MessageCache.patchMessageInPlace(
                messages = rows,
                targetId = "server-old",
                targetClientId = "cid-1",
                onlyStatuses = setOf("pending"),
            ) { MessageCache.markRetrying(it) },
        )
    }

    @Test
    fun replaceOptimisticUpsertsSavedFailureInPlaceKeepingConcurrentReceipts() {
        val failed = outgoing("server-1", clientId = "cid-1", status = "failed")
        val ahead = outgoing(
            "server-1",
            clientId = "cid-1",
            status = "read",
        ).copy(
            reads = listOf(MessageRead("u2", "Bob", "2026-12-20T10:00:05.000Z")),
        )
        val staleHttp = outgoing("server-1", clientId = "cid-1", status = "pending", text = "hello")
        var rows = MessageCache.insertMessage(emptyList(), failed)
        rows = MessageCache.insertMessage(rows, ahead)
        rows = MessageCache.replaceOptimistic(rows, "server-1", staleHttp)
        assertEquals(1, rows.size)
        assertEquals("read", rows[0].status)
        assertEquals(1, rows[0].reads.size)
    }

    private class MemoryStore(private var raw: String?) : CacheStore {
        var cleared = false
            private set

        override fun read(): String? = raw

        override fun write(text: String) {
            raw = text
        }

        override fun clear() {
            cleared = true
            raw = null
        }
    }
}
