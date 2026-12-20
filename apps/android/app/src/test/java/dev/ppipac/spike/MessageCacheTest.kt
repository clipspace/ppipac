package dev.ppipac.spike

import dev.ppipac.spike.data.CacheFile
import dev.ppipac.spike.data.CacheStore
import dev.ppipac.spike.data.CachedWorkspace
import dev.ppipac.spike.data.Chat
import dev.ppipac.spike.data.MediaUnavailableMeta
import dev.ppipac.spike.data.Message
import dev.ppipac.spike.data.MediaRef
import dev.ppipac.spike.data.MessageCache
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
    fun readerNoticesMergeOnlyOnAReadReceipt() {
        val notices = listOf(
            MessageReadNotice("m-1", MessageRead("a@s.whatsapp.net", "Ada", "2026-12-14T09:05:00Z")),
        )
        val messages = listOf(message())
        assertSame(messages, MessageCache.applyReceiptEventReaders(messages, "delivered", notices))
        assertSame(messages, MessageCache.applyReceiptEventReaders(messages, "sent", notices))
        assertSame(messages, MessageCache.applyReceiptEventReaders(messages, "failed", notices))
        val read = MessageCache.applyReceiptEventReaders(messages, "read", notices).single()
        assertEquals(listOf("a@s.whatsapp.net"), read.reads.map { it.remoteId })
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
