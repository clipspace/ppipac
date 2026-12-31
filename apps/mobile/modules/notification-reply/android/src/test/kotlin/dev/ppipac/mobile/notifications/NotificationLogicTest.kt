package dev.ppipac.mobile.notifications

import android.content.SharedPreferences
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NotificationLogicTest {
  private fun incoming(
    at: Long,
    text: String,
    messageId: String = "",
    senderId: String = "alice",
  ) = ThreadLine(
    at = at,
    sender = "Alice",
    senderId = senderId,
    avatar = "https://example.test/a.png",
    text = text,
    messageId = messageId,
  )

  @Test
  fun incomingLinesKeepOrderDedupeAndCapHistory() {
    var lines = emptyList<ThreadLine>()
    for (index in 1..7) {
      lines = NotificationLogic.appendIncomingLine(
        lines,
        incoming(1_000L + index, "msg $index", messageId = "m-$index"),
        now = 2_000L,
      )
    }
    assertEquals(5, lines.size)
    assertEquals("msg 3", lines.first().text)
    assertEquals("msg 7", lines.last().text)

    val duplicate = NotificationLogic.appendIncomingLine(
      lines,
      incoming(9_999L, "msg 7 duplicate", messageId = "m-7"),
      now = 10_000L,
    )
    assertEquals(lines, duplicate)
    assertEquals(5, duplicate.size)
  }

  @Test
  fun expiredLinesAreDroppedAndLegacyDefaultsAreIncomingSent() {
    val legacy = ThreadLine(0L, "Alice", "alice", "avatar", "hi")
    assertEquals(DIRECTION_INCOMING, legacy.direction)
    assertEquals(STATUS_SENT, legacy.status)

    val lines = listOf(
      incoming(1_000L, "old", "m-1").copy(at = 1_000L),
      incoming(LINE_TTL_MS + 50_000L, "new", "m-2"),
    )
    val pruned = NotificationLogic.pruneLines(lines, now = LINE_TTL_MS + 100_000L)
    assertEquals(1, pruned.size)
    assertEquals("new", pruned.single().text)
  }

  @Test
  fun outgoingReplyIsAppendedPendingAndDedupedByClientIdOrToken() {
    val base = listOf(incoming(1_000L, "hello", messageId = "m-1"))
    val pending = NotificationLogic.appendOutgoingPending(
      base,
      text = "my reply",
      clientId = "reply-c1",
      replyToken = "tok-1",
      at = 2_000L,
    )
    assertEquals(2, pending.size)
    val row = pending.last()
    assertTrue(row.isOutgoing)
    assertEquals("You", row.sender)
    assertEquals("me", row.senderId)
    assertEquals(STATUS_PENDING, row.status)
    assertEquals("reply-c1", row.clientId)
    assertEquals("tok-1", row.replyToken)

    val replayByClient = NotificationLogic.appendOutgoingPending(
      pending,
      text = "my reply",
      clientId = "reply-c1",
      replyToken = "tok-1",
      at = 3_000L,
    )
    assertEquals(2, replayByClient.size)
    assertEquals("reply-c1", replayByClient.last().clientId)

    // A second, distinct reply to the same banner reuses its reply token but
    // has a new client id: it must append a new row, never overwrite the first.
    val second = NotificationLogic.appendOutgoingPending(
      NotificationLogic.markOutgoingStatus(pending, STATUS_SENT, clientId = "reply-c1"),
      text = "second reply",
      clientId = "reply-c2",
      replyToken = "tok-1",
      at = 3_000L,
    )
    assertEquals(3, second.size)
    assertEquals("reply-c2", second.last().clientId)
    assertEquals(STATUS_PENDING, second.last().status)
  }

  @Test
  fun finishUpdatesStatusAndKeepsFailedRowVisible() {
    val base = listOf(incoming(1_000L, "hello", messageId = "m-1"))
    val pending = NotificationLogic.appendOutgoingPending(
      base,
      "my reply",
      "reply-c1",
      "tok-1",
      at = 2_000L,
    )
    val failed = NotificationLogic.markOutgoingStatus(
      pending,
      STATUS_FAILED,
      replyToken = "tok-1",
    )
    assertTrue(failed.last().status == STATUS_FAILED)
    assertTrue(failed.last().isOutgoing)
    assertEquals("my reply · Not sent", NotificationLogic.lineDisplayText(failed.last()))

    val sent = NotificationLogic.markOutgoingStatus(
      failed,
      STATUS_SENT,
      replyToken = "tok-1",
    )
    assertEquals(STATUS_SENT, sent.last().status)
    assertEquals("my reply", NotificationLogic.lineDisplayText(sent.last()))

    // A late failure must not hide an already sent row.
    val lateFailure = NotificationLogic.markOutgoingStatus(
      sent,
      STATUS_FAILED,
      replyToken = "tok-1",
    )
    assertEquals(STATUS_SENT, lateFailure.last().status)
  }

  @Test
  fun pendingDisplayTextIsSensible() {
    val pending = NotificationLogic.appendOutgoingPending(
      emptyList(),
      "hi",
      "reply-c1",
      "tok-1",
      at = 1_000L,
    ).single()
    assertEquals("hi · Sending…", NotificationLogic.lineDisplayText(pending))
  }

  @Test
  fun appendSentMessageDedupesByClientAndMessageIdAndPromotesPending() {
    val base = listOf(
      incoming(1_000L, "hello", messageId = "m-1"),
      NotificationLogic.appendOutgoingPending(
        emptyList(),
        "inline reply",
        "reply-c1",
        "tok-1",
        at = 2_000L,
      ).single(),
    )

    // Exact client id match promotes the pending row instead of duplicating.
    val promoted = NotificationLogic.appendSentMessage(
      base,
      "inline reply",
      clientId = "reply-c1",
      messageId = "m-out-1",
      at = 2_500L,
    )
    assertNotNull(promoted)
    assertEquals(2, promoted!!.size)
    assertEquals(STATUS_SENT, promoted.last().status)
    assertEquals("m-out-1", promoted.last().messageId)

    // Same client id/message id again is a no-op (null = no refresh needed).
    val duplicate = NotificationLogic.appendSentMessage(
      promoted,
      "inline reply",
      clientId = "reply-c1",
      messageId = "m-out-1",
      at = 3_000L,
    )
    assertNull(duplicate)

    // A different client id/message id with the same text reconciles a recent
    // pending inline reply rather than adding a second row.
    val reconciled = NotificationLogic.appendSentMessage(
      base,
      "inline reply",
      clientId = "app-generated-id",
      messageId = "m-out-2",
      at = 2_500L,
    )
    assertNotNull(reconciled)
    assertEquals(2, reconciled!!.size)
    assertEquals(STATUS_SENT, reconciled.last().status)
    assertEquals("app-generated-id", reconciled.last().clientId)
  }

  @Test
  fun appendSentMessageAddsNewOwnRowAndCapsHistory() {
    var lines = listOf(incoming(1_000L, "hello", messageId = "m-1"))
    lines = NotificationLogic.appendSentMessage(
      lines,
      "sent from app",
      clientId = "c-1",
      messageId = "m-out-1",
      at = 2_000L,
    )!!
    assertEquals(2, lines.size)
    assertTrue(lines.last().isOutgoing)
    assertEquals(STATUS_SENT, lines.last().status)

    lines = NotificationLogic.appendSentMessage(
      lines,
      "second",
      clientId = "c-2",
      messageId = "m-out-2",
      at = 3_000L,
    )!!
    assertEquals(3, lines.size)
  }

  @Test
  fun pendingPushUpsertsDedupesPrunesTtlAndMax() {
    fun push(
      id: String,
      chatId: String = "chat-1",
      at: Long = 1_000L,
      receivedAt: Long = at,
    ) = PendingPushMessage(
      chatId = chatId,
      messageId = id,
      text = "text $id",
      senderName = "Alice",
      senderId = "alice",
      kind = "text",
      timestamp = at,
      source = "whatsapp",
      picture = "",
      avatar = "https://example.test/chat.png",
      senderAvatar = "https://example.test/a.png",
      title = "Alice",
      isGroup = false,
      unread = 1,
      body = "text $id",
      receivedAt = receivedAt,
    )

    var messages = emptyList<PendingPushMessage>()
    messages = NotificationLogic.upsertPendingPush(messages, push("m-1", at = 1_000L), now = 1_000L)
    messages = NotificationLogic.upsertPendingPush(messages, push("m-2", at = 2_000L), now = 2_000L)
    assertEquals(listOf("m-1", "m-2"), messages.map { it.messageId })

    // Upsert by message id replaces rather than duplicates.
    messages = NotificationLogic.upsertPendingPush(
      messages,
      push("m-2", at = 2_500L),
      now = 2_500L,
    )
    assertEquals(listOf("m-1", "m-2"), messages.map { it.messageId })
    assertEquals(2_500L, messages.last().timestamp)

    // TTL drops old rows relative to receivedAt.
    val pruned = NotificationLogic.prunePendingPushes(
      listOf(
        push("old", receivedAt = 1_000L),
        push("fresh", receivedAt = PENDING_PUSH_TTL_MS + 10_000L),
      ),
      now = PENDING_PUSH_TTL_MS + 20_000L,
    )
    assertEquals(listOf("fresh"), pruned.map { it.messageId })

    // Bounded count keeps the newest entries.
    var bounded = emptyList<PendingPushMessage>()
    for (index in 1..(MAX_PENDING_PUSHES + 5)) {
      bounded = NotificationLogic.upsertPendingPush(
        bounded,
        push("m-$index", at = index.toLong(), receivedAt = index.toLong()),
        now = index.toLong(),
      )
    }
    assertEquals(MAX_PENDING_PUSHES, bounded.size)
    assertEquals("m-6", bounded.first().messageId)
    assertEquals("m-${MAX_PENDING_PUSHES + 5}", bounded.last().messageId)

    assertEquals("m:abc", NotificationLogic.pendingPushKey(push("abc")))
    assertTrue(NotificationLogic.pendingPushKey(push("")).startsWith("c:chat-1:"))
  }

  private fun mediaPush(
    id: String = "m-media",
    mediaId: String = "ca7d2498-2b3e-44ff-bea3-7f2950061c66",
  ) = PendingPushMessage(
    chatId = "chat-1",
    messageId = id,
    text = "",
    senderName = "Alice",
    senderId = "alice",
    kind = "video",
    timestamp = 1_700_000_000_123L,
    source = "whatsapp",
    picture = "https://example.test/pic",
    avatar = "https://example.test/chat.png",
    senderAvatar = "https://example.test/a.png",
    title = "Alice",
    isGroup = false,
    unread = 1,
    body = "Alice: Video",
    receivedAt = 1_700_000_001_000L,
    mediaId = mediaId,
    mediaKind = "video",
    mediaMimeType = "video/mp4",
    mediaSizeBytes = 12_345L,
    mediaWidth = 720,
    mediaHeight = 1280,
    mediaDurationMs = 4_200L,
    mediaFileName = "clip.mp4",
    thumbnailAvailable = true,
  )

  @Test
  fun pendingPushMediaMetadataRoundTripsThroughPendingListJson() {
    val original = listOf(mediaPush(), mediaPush(id = "m-text").copy(
      mediaId = "",
      mediaKind = "",
      mediaMimeType = "",
      mediaSizeBytes = null,
      mediaWidth = null,
      mediaHeight = null,
      mediaDurationMs = null,
      mediaFileName = "",
      thumbnailAvailable = false,
    ))

    val encoded = NotificationStore.encodePendingList(original)
    val array = JSONArray(encoded)
    assertEquals(2, array.length())
    val first = array.getJSONObject(0)
    assertEquals("ca7d2498-2b3e-44ff-bea3-7f2950061c66", first.getString("media_id"))
    assertEquals("video", first.getString("media_kind"))
    assertEquals("video/mp4", first.getString("media_mime_type"))
    assertEquals(12_345L, first.getLong("media_size_bytes"))
    assertEquals(720, first.getInt("media_width"))
    assertEquals(1280, first.getInt("media_height"))
    assertEquals(4_200L, first.getLong("media_duration_ms"))
    assertEquals("clip.mp4", first.getString("media_file_name"))
    assertTrue(first.getBoolean("thumbnail_available"))
    val second = array.getJSONObject(1)
    assertEquals("", second.getString("media_id"))
    assertFalse(second.getBoolean("thumbnail_available"))
    assertFalse(second.has("media_size_bytes"))
    assertFalse(second.has("media_width"))

    assertEquals(original, NotificationStore.decodePendingList(encoded))
  }

  @Test
  fun legacyPendingListWithoutMediaFieldsDecodesWithDefaults() {
    val legacy = """
      [
        {
          "chat_id": "chat-1",
          "message_id": "old-1",
          "text": "hello",
          "sender_name": "Alice",
          "sender_id": "alice",
          "kind": "text",
          "timestamp": 1700000000000,
          "source": "whatsapp",
          "picture": "",
          "avatar": "",
          "sender_avatar": "",
          "title": "Alice",
          "is_group": false,
          "unread": 1,
          "body": "Alice: hello",
          "received_at": 1700000000500
        },
        {"message_id": "skip-no-chat", "text": "dropped"}
      ]
    """.trimIndent()
    val decoded = NotificationStore.decodePendingList(legacy)
    assertEquals(1, decoded.size)
    val message = decoded.single()
    assertEquals("old-1", message.messageId)
    assertEquals("hello", message.text)
    assertEquals("", message.mediaId)
    assertEquals("", message.mediaKind)
    assertEquals("", message.mediaMimeType)
    assertNull(message.mediaSizeBytes)
    assertNull(message.mediaWidth)
    assertNull(message.mediaHeight)
    assertNull(message.mediaDurationMs)
    assertEquals("", message.mediaFileName)
    assertFalse(message.thumbnailAvailable)
    assertTrue(NotificationStore.decodePendingList("not json").isEmpty())
    assertTrue(NotificationStore.decodePendingList("").isEmpty())
  }

  @Test
  fun pendingListDecodeAcceptsStringEncodedMediaMetadataFromOlderBridges() {
    val raw = """[{
      "chat_id":"chat-1","message_id":"m-1","text":"","sender_name":"Alice",
      "sender_id":"alice","kind":"video","timestamp":"1700000000123",
      "source":"whatsapp","picture":"https://example.test/pic","avatar":"",
      "sender_avatar":"","title":"Alice","is_group":false,"unread":1,
      "body":"Alice: Video","received_at":"1700000001000",
      "media_id":"ca7d2498-2b3e-44ff-bea3-7f2950061c66",
      "media_kind":"video","media_mime_type":"video/mp4",
      "media_size_bytes":"12345","media_width":"720","media_height":"1280",
      "media_duration_ms":"4200","media_file_name":"clip.mp4",
      "thumbnail_available":"true"
    }]"""
    val message = NotificationStore.decodePendingList(raw).single()
    assertEquals("ca7d2498-2b3e-44ff-bea3-7f2950061c66", message.mediaId)
    assertEquals("video", message.mediaKind)
    assertEquals("video/mp4", message.mediaMimeType)
    assertEquals(12_345L, message.mediaSizeBytes)
    assertEquals(720, message.mediaWidth)
    assertEquals(1280, message.mediaHeight)
    assertEquals(4_200L, message.mediaDurationMs)
    assertEquals("clip.mp4", message.mediaFileName)
    assertTrue(message.thumbnailAvailable)
  }

  @Test
  fun parseMediaMetadataReadsPushStringsAndDefaultsSafely() {
    val media = NotificationLogic.parseMediaMetadata(
      mapOf(
        "media_id" to " ca7d2498-2b3e-44ff-bea3-7f2950061c66 ",
        "media_kind" to "video",
        "media_mime_type" to "video/mp4",
        "media_size_bytes" to "12345",
        "media_width" to "720",
        "media_height" to "1280",
        "media_duration_ms" to "4200",
        "media_file_name" to "clip.mp4",
        "thumbnail_available" to "true",
      ),
    )
    assertEquals("ca7d2498-2b3e-44ff-bea3-7f2950061c66", media.mediaId)
    assertEquals("video", media.mediaKind)
    assertEquals("video/mp4", media.mediaMimeType)
    assertEquals(12_345L, media.mediaSizeBytes)
    assertEquals(720, media.mediaWidth)
    assertEquals(1280, media.mediaHeight)
    assertEquals(4_200L, media.mediaDurationMs)
    assertEquals("clip.mp4", media.mediaFileName)
    assertTrue(media.thumbnailAvailable)

    val empty = NotificationLogic.parseMediaMetadata(emptyMap())
    assertEquals("", empty.mediaId)
    assertEquals("", empty.mediaKind)
    assertEquals("", empty.mediaMimeType)
    assertNull(empty.mediaSizeBytes)
    assertNull(empty.mediaWidth)
    assertNull(empty.mediaHeight)
    assertNull(empty.mediaDurationMs)
    assertEquals("", empty.mediaFileName)
    assertFalse(empty.thumbnailAvailable)

    val invalid = NotificationLogic.parseMediaMetadata(
      mapOf(
        "media_size_bytes" to "-1",
        "media_width" to "0",
        "media_height" to "wide",
        "media_duration_ms" to "NaN",
        "thumbnail_available" to "false",
      ),
    )
    assertNull(invalid.mediaSizeBytes)
    assertNull(invalid.mediaWidth)
    assertNull(invalid.mediaHeight)
    assertNull(invalid.mediaDurationMs)
    assertFalse(invalid.thumbnailAvailable)
    assertTrue(
      NotificationLogic.parseMediaMetadata(mapOf("thumbnail_available" to "1"))
        .thumbnailAvailable,
    )
  }

  @Test
  fun senderAvatarUrlSelectionAndLastGoodKeysAreStable() {
    assertEquals(
      "https://example.test/sender.jpg",
      NotificationLogic.senderRowAvatarUrl(true, "https://example.test/sender.jpg", "https://example.test/group.jpg"),
    )
    assertEquals("", NotificationLogic.senderRowAvatarUrl(true, null, "https://example.test/group.jpg"))
    assertEquals(
      "https://example.test/chat.jpg",
      NotificationLogic.senderRowAvatarUrl(false, null, "https://example.test/chat.jpg"),
    )
    assertEquals(
      "https://example.test/chat.jpg",
      NotificationLogic.conversationAvatarUrl(true, "https://example.test/chat.jpg", "https://example.test/sender.jpg"),
    )
    assertEquals(
      "https://example.test/sender.jpg",
      NotificationLogic.conversationAvatarUrl(false, "https://example.test/chat.jpg", "https://example.test/sender.jpg"),
    )
    assertNull(NotificationLogic.conversationAvatarUrl(true, null, "https://example.test/sender.jpg"))

    val key = NotificationLogic.senderAvatarCacheKey("chat-1", "alice")
    assertNotNull(key)
    assertEquals(key, NotificationLogic.senderAvatarCacheKey(" chat-1 ", " alice ", "Alice"))
    assertTrue(key != NotificationLogic.senderAvatarCacheKey("chat-1", "bob"))
    assertTrue(key != NotificationLogic.senderAvatarCacheKey("chat-2", "alice"))
    assertEquals(
      NotificationLogic.senderAvatarCacheKey("chat-1", "", "Legacy Name"),
      NotificationLogic.senderAvatarCacheKey("chat-1", "Legacy Name"),
    )
    assertNull(NotificationLogic.senderAvatarCacheKey("", "alice"))
    assertNull(NotificationLogic.senderAvatarCacheKey("chat-1", "", ""))
  }

  @Test
  fun senderAvatarNeedsSkipsCachedOutgoingAndLastGoodRowsButRefreshesLatestUrl() {
    val lines = listOf(
      incoming(1_000L, "old", "m-1", senderId = "alice").copy(avatar = "https://example.test/a-v1.jpg"),
      incoming(2_000L, "new", "m-2", senderId = "alice").copy(avatar = "https://example.test/a-v2.jpg"),
      incoming(3_000L, "bob", "m-3", senderId = "bob").copy(avatar = "https://example.test/b.jpg"),
      NotificationLogic.appendOutgoingPending(emptyList(), "my reply", "c-1", "tok", 4_000L).single(),
    )
    val aliceKey = NotificationLogic.senderAvatarCacheKey("chat-1", "alice")!!
    val bobKey = NotificationLogic.senderAvatarCacheKey("chat-1", "bob")!!

    // No cache at all: both rows of alice dedupe to their URLs, bob and the
    // latest alice URL (v2) are requested; outgoing "You" is never requested.
    val fresh = NotificationLogic.senderAvatarNeeds(
      chatId = "chat-1",
      isGroup = true,
      lines = lines,
      chatAvatar = "https://example.test/group.jpg",
      urlCached = { false },
      senderLastGoodExists = { false },
    )
    assertEquals(
      listOf("https://example.test/a-v1.jpg", "https://example.test/a-v2.jpg", "https://example.test/b.jpg"),
      fresh.map { it.url },
    )
    assertTrue(fresh.none { it.senderId == "me" || it.senderName == "You" })

    // With alice's last-good present, only her newest URL is refreshed, and
    // bob still needs a fetch.
    val withLastGood = NotificationLogic.senderAvatarNeeds(
      chatId = "chat-1",
      isGroup = true,
      lines = lines,
      chatAvatar = "https://example.test/group.jpg",
      urlCached = { false },
      senderLastGoodExists = { it == aliceKey },
    )
    assertEquals(
      setOf("https://example.test/a-v2.jpg", "https://example.test/b.jpg"),
      withLastGood.map { it.url }.toSet(),
    )
    assertEquals(aliceKey, withLastGood.first { it.senderId == "alice" }.cacheKey)

    // Once all URLs are cached nothing is scheduled, even for bob.
    val cached = NotificationLogic.senderAvatarNeeds(
      chatId = "chat-1",
      isGroup = true,
      lines = lines,
      chatAvatar = "https://example.test/group.jpg",
      urlCached = { true },
      senderLastGoodExists = { it == bobKey },
    )
    assertTrue(cached.isEmpty())

    // History and outgoing rows are untouched by planning an avatar refresh.
    assertEquals(4, lines.size)
    assertTrue(lines.last().isOutgoing)
    assertEquals("my reply · Sending…", NotificationLogic.lineDisplayText(lines.last()))
  }

  @Test
  fun senderAvatarNeedsUsesChatAvatarFallbackForDirectChatOnly() {
    val direct = listOf(
      ThreadLine(
        at = 1_000L,
        sender = "Alice",
        senderId = "alice",
        avatar = "",
        text = "hi",
      ),
    )
    val needs = NotificationLogic.senderAvatarNeeds(
      chatId = "chat-1",
      isGroup = false,
      lines = direct,
      chatAvatar = "https://example.test/chat.jpg",
      urlCached = { false },
      senderLastGoodExists = { false },
    )
    assertEquals(listOf("https://example.test/chat.jpg"), needs.map { it.url })
    assertEquals(NotificationLogic.senderAvatarCacheKey("chat-1", "alice"), needs.single().cacheKey)

    val groupNeeds = NotificationLogic.senderAvatarNeeds(
      chatId = "chat-1",
      isGroup = true,
      lines = direct,
      chatAvatar = "https://example.test/chat.jpg",
      urlCached = { false },
      senderLastGoodExists = { false },
    )
    assertTrue(groupNeeds.isEmpty())
  }

  @Test
  fun avatarRetryPolicyIsBoundedWithBackoffAndRetryableStatuses() {
    assertTrue(NotificationLogic.shouldRetryAvatar(retryable = true, retriesDone = 0))
    assertTrue(NotificationLogic.shouldRetryAvatar(retryable = true, retriesDone = AVATAR_MAX_RETRIES - 1))
    assertFalse(NotificationLogic.shouldRetryAvatar(retryable = true, retriesDone = AVATAR_MAX_RETRIES))
    assertFalse(NotificationLogic.shouldRetryAvatar(retryable = false, retriesDone = 0))

    val first = NotificationLogic.avatarRetryDelayMs(0)
    val second = NotificationLogic.avatarRetryDelayMs(1)
    assertTrue(first > 0L)
    assertTrue(second > first)
    assertEquals(second, NotificationLogic.avatarRetryDelayMs(99))

    for (code in listOf(403, 408, 425, 429, 500, 502, 503, 599)) {
      assertTrue("HTTP $code should retry", NotificationLogic.isRetryableImageStatus(code))
    }
    for (code in listOf(400, 401, 404, 410, 304, 200)) {
      assertFalse("HTTP $code should not retry", NotificationLogic.isRetryableImageStatus(code))
    }
  }

  @Test
  fun avatarDeferredRetryPolicyIsBoundedAndBacksOff() {
    assertTrue(NotificationLogic.shouldRetryAvatarLater(retryable = true, deferredRetriesDone = 0))
    assertTrue(
      NotificationLogic.shouldRetryAvatarLater(
        retryable = true,
        deferredRetriesDone = AVATAR_MAX_DEFERRED_RETRIES - 1,
      ),
    )
    assertFalse(
      NotificationLogic.shouldRetryAvatarLater(
        retryable = true,
        deferredRetriesDone = AVATAR_MAX_DEFERRED_RETRIES,
      ),
    )
    assertFalse(NotificationLogic.shouldRetryAvatarLater(retryable = false, deferredRetriesDone = 0))
    val first = NotificationLogic.avatarDeferredRetryDelayMs(0)
    val second = NotificationLogic.avatarDeferredRetryDelayMs(1)
    assertTrue(first >= 5_000L)
    assertTrue(second > first)
    assertEquals(second, NotificationLogic.avatarDeferredRetryDelayMs(99))
    assertTrue(
      NotificationLogic.avatarNegativeTtlMs(retryableFailure = true) <
        NotificationLogic.avatarNegativeTtlMs(retryableFailure = false),
    )
  }

  @Test
  fun senderRowAvatarForLineFallsBackToLatestPushAndPersistedSenderOnly() {
    val line = ThreadLine(
      at = 1_000L,
      sender = "Jan Kováč",
      senderId = "jan",
      avatar = "",
      text = "ahoj",
    )
    // Latest push's sender_avatar repairs a stored group line with empty avatar.
    assertEquals(
      "https://example.test/jan.jpg",
      NotificationLogic.senderRowAvatarUrlForLine(
        isGroup = true,
        lineAvatar = line.avatar,
        lineSenderId = line.senderId,
        chatAvatar = "https://example.test/group.jpg",
        latestSenderId = "jan",
        latestSenderAvatar = "https://example.test/jan.jpg",
      ),
    )
    // A different member never borrows the latest sender's face or group icon.
    assertEquals(
      "",
      NotificationLogic.senderRowAvatarUrlForLine(
        isGroup = true,
        lineAvatar = "",
        lineSenderId = "olikk",
        chatAvatar = "https://example.test/group.jpg",
        latestSenderId = "jan",
        latestSenderAvatar = "https://example.test/jan.jpg",
      ),
    )
    // Persisted per-sender URL refetches an older empty line.
    assertEquals(
      "https://example.test/persisted.jpg",
      NotificationLogic.senderRowAvatarUrlForLine(
        isGroup = true,
        lineAvatar = "",
        lineSenderId = "olikk",
        chatAvatar = "https://example.test/group.jpg",
        persistedSenderAvatarUrl = "https://example.test/persisted.jpg",
      ),
    )
    // 1:1 keeps the contact/chat photo fallback, a line's own URL always wins.
    assertEquals(
      "https://example.test/chat.jpg",
      NotificationLogic.senderRowAvatarUrlForLine(
        isGroup = false,
        lineAvatar = "",
        lineSenderId = "jan",
        chatAvatar = "https://example.test/chat.jpg",
      ),
    )
    assertEquals(
      "https://example.test/own.jpg",
      NotificationLogic.senderRowAvatarUrlForLine(
        isGroup = true,
        lineAvatar = "https://example.test/own.jpg",
        lineSenderId = "jan",
        chatAvatar = "https://example.test/group.jpg",
        persistedSenderAvatarUrl = "https://example.test/persisted.jpg",
      ),
    )
  }

  @Test
  fun senderAvatarNeedsRepairsEmptyGroupLinesFromPushAndPersistedUrls() {
    val lines = listOf(
      ThreadLine(
        at = 1_000L,
        sender = "Olikk",
        senderId = "olikk",
        avatar = "",
        text = "old",
      ),
      ThreadLine(
        at = 2_000L,
        sender = "Jan Kováč",
        senderId = "jan",
        avatar = "",
        text = "new",
      ),
    )
    val needs = NotificationLogic.senderAvatarNeeds(
      chatId = "chat-1",
      isGroup = true,
      lines = lines,
      chatAvatar = "https://example.test/group.jpg",
      urlCached = { false },
      senderLastGoodExists = { false },
      latestSenderId = "jan",
      latestSenderAvatar = "https://example.test/jan.jpg",
      persistedSenderAvatarUrl = { key ->
        if (key == NotificationLogic.senderAvatarCacheKey("chat-1", "olikk")) {
          "https://example.test/olikk.jpg"
        } else {
          null
        }
      },
    )
    assertEquals(
      setOf("https://example.test/olikk.jpg", "https://example.test/jan.jpg"),
      needs.map { it.url }.toSet(),
    )
    // Group icon is never requested as a sender row.
    assertTrue(needs.none { it.url == "https://example.test/group.jpg" })
  }

  @Test
  fun repostGateAllowsIconRefreshOnlyForCurrentActiveBannerAndSlotDrift() {
    assertTrue(
      NotificationLogic.shouldRepostBanner(
        expectedChatId = "chat-1",
        currentChatId = "chat-1",
        expectedBannerToken = 7L,
        currentBannerToken = 7L,
        expectedSlot = 2L,
        currentSlot = 3L,
        hasPendingPlaceholder = false,
        bannerActive = true,
      ),
    )
    assertFalse(
      NotificationLogic.shouldRepostBanner(
        expectedChatId = "chat-1",
        currentChatId = "chat-1",
        expectedBannerToken = 7L,
        currentBannerToken = 8L,
        expectedSlot = 2L,
        currentSlot = 3L,
        hasPendingPlaceholder = false,
        bannerActive = true,
      ),
    )
    assertFalse(
      NotificationLogic.shouldRepostBanner(
        expectedChatId = "chat-1",
        currentChatId = "chat-1",
        expectedBannerToken = 7L,
        currentBannerToken = 7L,
        expectedSlot = 2L,
        currentSlot = 2L,
        hasPendingPlaceholder = true,
        bannerActive = true,
      ),
    )
    assertFalse(
      NotificationLogic.shouldRepostBanner(
        expectedChatId = "chat-1",
        currentChatId = "chat-1",
        expectedBannerToken = 7L,
        currentBannerToken = 7L,
        expectedSlot = 2L,
        currentSlot = 2L,
        hasPendingPlaceholder = false,
        bannerActive = false,
      ),
    )
    // Legacy tokenless banner keeps the strict slot guard.
    assertFalse(
      NotificationLogic.shouldRepostBanner(
        expectedChatId = "chat-1",
        currentChatId = "chat-1",
        expectedBannerToken = 0L,
        currentBannerToken = 0L,
        expectedSlot = 2L,
        currentSlot = 3L,
        hasPendingPlaceholder = false,
        bannerActive = true,
      ),
    )
    assertFalse(
      NotificationLogic.shouldRepostBanner(
        expectedChatId = "chat-1",
        currentChatId = "chat-2",
        expectedBannerToken = 7L,
        currentBannerToken = 7L,
        expectedSlot = 2L,
        currentSlot = 2L,
        hasPendingPlaceholder = false,
        bannerActive = true,
      ),
    )
  }

  @Test
  fun pendingPushAvatarFieldsRoundTripAndLegacyDecodeDefaults() {
    val original = listOf(
      mediaPush().copy(
        avatar = "https://example.test/chat.jpg",
        senderAvatar = "https://example.test/sender.jpg",
      ),
    )
    val encoded = NotificationStore.encodePendingList(original)
    val obj = JSONArray(encoded).getJSONObject(0)
    assertEquals("https://example.test/chat.jpg", obj.getString("avatar"))
    assertEquals("https://example.test/sender.jpg", obj.getString("sender_avatar"))
    val decoded = NotificationStore.decodePendingList(encoded).single()
    assertEquals("https://example.test/chat.jpg", decoded.avatar)
    assertEquals("https://example.test/sender.jpg", decoded.senderAvatar)

    val legacy = NotificationStore.decodePendingList(
      """[{"chat_id":"chat-1","message_id":"m-1","text":"hi"}]""",
    ).single()
    assertEquals("", legacy.avatar)
    assertEquals("", legacy.senderAvatar)
  }

  @Test
  fun avatarNegativeCacheExpiresAndClearsOnNewPush() {
    val cache = AvatarNegativeCache(ttlMs = 12_000L)
    val key = "1048576|https://example.test/sender.jpg"
    assertFalse(cache.isBlocked(key, now = 1_000L))
    cache.markFailed(key, now = 1_000L)
    assertTrue(cache.isBlocked(key, now = 1_001L))
    assertTrue(cache.isBlocked(key, now = 12_999L))
    // TTL expiry unblocks without a new push.
    assertFalse(cache.isBlocked(key, now = 13_000L))

    cache.markFailed(key, now = 20_000L)
    assertTrue(cache.isBlocked(key, now = 20_001L))
    // A new push/new-message render clears the URL so the fetch retries now.
    cache.clear(key)
    assertFalse(cache.isBlocked(key, now = 20_002L))
    cache.markFailed(key, now = 30_000L)
    cache.clearAll()
    assertFalse(cache.isBlocked(key, now = 30_001L))
  }

  @Test
  fun inlineReplyClientIdMatchesJsImplementation() {
    assertEquals(
      "reply-8d9c36ac-81f89c79-c8b80fa7-f89081fd",
      NotificationLogic.inlineReplyClientId(
        notificationId = "chat-1",
        notificationDate = "1700000000123",
        messageId = "m-9",
        action = "ppipac-reply",
        chatId = "chat-1",
        text = "Hello world",
      ),
    )
    assertEquals(
      "reply-dffb3b0c-9fb9b607-72a62a45-54964c4b",
      NotificationLogic.inlineReplyClientId(
        notificationId = "chat-2",
        notificationDate = "0",
        messageId = "",
        action = "ppipac-reply",
        chatId = "chat-2",
        text = "čau",
      ),
    )
    assertFalse(
      NotificationLogic.inlineReplyClientId("c", "1", "m", "ppipac-reply", "c", "a") ==
        NotificationLogic.inlineReplyClientId("c", "1", "m", "ppipac-reply", "c", "b"),
    )
    // The per-reply token (nonce) is part of the seed: the same replay keeps
    // its client id, while a new identical reply on the rebuilt banner differs.
    val withToken = NotificationLogic.inlineReplyClientId(
      notificationId = "chat-1",
      notificationDate = "1700000000123",
      messageId = "m-9",
      action = "ppipac-reply",
      chatId = "chat-1",
      text = "Hello world",
      replyToken = "reply-token-1",
    )
    assertEquals("reply-44f6bb86-b8826f5b-f9948c59-5e4b5b9f", withToken)
    assertEquals(
      withToken,
      NotificationLogic.inlineReplyClientId(
        notificationId = "chat-1",
        notificationDate = "1700000000123",
        messageId = "m-9",
        action = "ppipac-reply",
        chatId = "chat-1",
        text = "Hello world",
        replyToken = "reply-token-1",
      ),
    )
    assertFalse(
      withToken == NotificationLogic.inlineReplyClientId(
        notificationId = "chat-1",
        notificationDate = "1700000000123",
        messageId = "m-9",
        action = "ppipac-reply",
        chatId = "chat-1",
        text = "Hello world",
        replyToken = "reply-token-2",
      ),
    )
    // Blank tokens preserve the legacy (pre-nonce) deterministic id.
    assertEquals(
      NotificationLogic.inlineReplyClientId(
        "chat-1",
        "1700000000123",
        "m-9",
        "ppipac-reply",
        "chat-1",
        "Hello world",
      ),
      NotificationLogic.inlineReplyClientId(
        "chat-1",
        "1700000000123",
        "m-9",
        "ppipac-reply",
        "chat-1",
        "Hello world",
        replyToken = "  ",
      ),
    )
  }

  @Test
  fun clearAllStateWipesEveryNotificationPrefAndCancelsBanners() {
    val prefs = FakeSharedPreferences(
      mapOf(
        "thread.chat-1" to """{"lines":[]}""",
        "line.chat-1" to "legacy",
        "push.pending.messages" to """[{"chat_id":"chat-1","text":"secret"}]""",
        "banner.chat-1" to """{"tag":"chat-1"}""",
        "summary.expo" to "{}",
        "summary.chat" to "chat-1",
        "reply.stale" to "[]",
        "reply.banner.chat-1" to "1",
      ),
    )
    var cancelled = false
    NotificationStore.clearAllState(prefs) { cancelled = true }
    assertTrue(prefs.values.isEmpty())
    assertTrue(cancelled)
  }

  @Test
  fun clearAllStateStillClearsWhenBannerCancellationFails() {
    val prefs = FakeSharedPreferences(mapOf("thread.chat-1" to "{}"))
    NotificationStore.clearAllState(prefs) {
      throw IllegalStateException("no notification manager")
    }
    assertTrue(prefs.values.isEmpty())
  }

  private class FakeSharedPreferences(
    initial: Map<String, String>,
  ) : SharedPreferences {
    val values = initial.toMutableMap()
    private val listeners = mutableSetOf<SharedPreferences.OnSharedPreferenceChangeListener>()

    override fun getAll(): MutableMap<String, *> = HashMap(values)

    override fun getString(key: String, defValue: String?): String? =
      values[key] ?: defValue

    override fun getStringSet(
      key: String,
      defValues: MutableSet<String>?,
    ): MutableSet<String>? = defValues

    override fun getInt(key: String, defValue: Int): Int =
      values[key]?.toIntOrNull() ?: defValue

    override fun getLong(key: String, defValue: Long): Long =
      values[key]?.toLongOrNull() ?: defValue

    override fun getFloat(key: String, defValue: Float): Float =
      values[key]?.toFloatOrNull() ?: defValue

    override fun getBoolean(key: String, defValue: Boolean): Boolean =
      values[key]?.toBooleanStrictOrNull() ?: defValue

    override fun contains(key: String): Boolean = values.containsKey(key)

    override fun edit(): SharedPreferences.Editor = object : SharedPreferences.Editor {
      private val pending = mutableMapOf<String, String?>()
      private var shouldClear = false

      override fun putString(key: String, value: String?): SharedPreferences.Editor {
        pending[key] = value
        return this
      }

      override fun putStringSet(
        key: String,
        values: MutableSet<String>?,
      ): SharedPreferences.Editor {
        pending[key] = values?.joinToString(",")
        return this
      }

      override fun putInt(key: String, value: Int): SharedPreferences.Editor {
        pending[key] = value.toString()
        return this
      }

      override fun putLong(key: String, value: Long): SharedPreferences.Editor {
        pending[key] = value.toString()
        return this
      }

      override fun putFloat(key: String, value: Float): SharedPreferences.Editor {
        pending[key] = value.toString()
        return this
      }

      override fun putBoolean(key: String, value: Boolean): SharedPreferences.Editor {
        pending[key] = value.toString()
        return this
      }

      override fun remove(key: String): SharedPreferences.Editor {
        pending[key] = null
        return this
      }

      override fun clear(): SharedPreferences.Editor {
        shouldClear = true
        pending.clear()
        return this
      }

      override fun commit(): Boolean {
        apply()
        return true
      }

      override fun apply() {
        if (shouldClear) values.clear()
        for ((key, value) in pending) {
          if (value == null) values.remove(key) else values[key] = value
        }
      }
    }

    override fun registerOnSharedPreferenceChangeListener(
      listener: SharedPreferences.OnSharedPreferenceChangeListener?,
    ) {
      if (listener != null) listeners.add(listener)
    }

    override fun unregisterOnSharedPreferenceChangeListener(
      listener: SharedPreferences.OnSharedPreferenceChangeListener?,
    ) {
      if (listener != null) listeners.remove(listener)
    }
  }
}
