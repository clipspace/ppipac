package dev.ppipac.mobile.notifications

import android.content.SharedPreferences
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

    for (code in listOf(408, 425, 429, 500, 502, 503, 599)) {
      assertTrue("HTTP $code should retry", NotificationLogic.isRetryableImageStatus(code))
    }
    for (code in listOf(400, 401, 403, 404, 410, 304, 200)) {
      assertFalse("HTTP $code should not retry", NotificationLogic.isRetryableImageStatus(code))
    }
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
