package dev.ppipac.mobile.notifications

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
  }
}
