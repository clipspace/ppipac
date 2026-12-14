package dev.ppipac.spike.data

import java.time.Instant
import java.time.temporal.ChronoUnit

/**
 * Fixture data for the "look around without a server" path on the connect
 * screen. It exists so the screens and the keyboard behaviour can be checked on
 * a device without anyone's password; nothing here touches the network.
 */
object DemoData {

    private fun at(minutesAgo: Long): String =
        Instant.now().minus(minutesAgo, ChronoUnit.MINUTES).toString()

    private fun dayAgo(days: Long, minutes: Long): String =
        Instant.now().minus(days, ChronoUnit.DAYS).minus(minutes, ChronoUnit.MINUTES).toString()

    fun chats(): List<Chat> = listOf(
        Chat(
            id = "demo-1",
            title = "Marta",
            kind = "direct",
            unreadCount = 2,
            muted = false,
            lastMessageAt = at(4),
            preview = "so the attach sheet is gone for now?",
            lastMessageId = "demo-1-m8",
            lastDirection = "incoming",
        ),
        Chat(
            id = "demo-2",
            title = "ppipac beta",
            kind = "group",
            unreadCount = 0,
            muted = true,
            lastMessageAt = at(95),
            preview = "Release notes are in the repo, not in the chat.",
            lastMessageId = "demo-2-m3",
            lastDirection = "outgoing",
        ),
        Chat(
            id = "demo-3",
            title = "Tomáš",
            kind = "direct",
            unreadCount = 0,
            muted = false,
            lastMessageAt = dayAgo(2, 30),
            preview = "Photo",
            lastMessageId = "demo-3-m2",
            lastDirection = "incoming",
        ),
    )

    fun messages(chatId: String): List<Message> = when (chatId) {
        "demo-1" -> marta()
        "demo-2" -> beta()
        else -> tomas()
    }

    private fun marta(): List<Message> = listOf(
        msg("demo-1-m1", "demo-1", "incoming", dayAgo(1, 40), "did you see the keyboard bug on the Pixel?"),
        msg("demo-1-m2", "demo-1", "outgoing", dayAgo(1, 38), "the gap above the composer?", status = "read"),
        msg("demo-1-m3", "demo-1", "incoming", dayAgo(1, 37), "yes. it jumps about 30 px when you swipe the list"),
        msg("demo-1-m4", "demo-1", "outgoing", dayAgo(1, 30), "that is the old keyboardDidShow arithmetic, the new screen does not do it", status = "read"),
        msg("demo-1-m5", "demo-1", "incoming", at(64), "and the insets are exact?"),
        msg("demo-1-m6", "demo-1", "outgoing", at(60), "exactly. ime.bottom from the platform, one union with the nav bar", status = "delivered"),
        msg("demo-1-m7", "demo-1", "incoming", at(9), "ok that is the whole reason we are trying kotlin, right"),
        msg("demo-1-m8", "demo-1", "incoming", at(4), "so the attach sheet is gone for now?"),
    )

    private fun beta(): List<Message> = listOf(
        msg("demo-2-m1", "demo-2", "incoming", dayAgo(1, 200), "who is building the android client?", sender = "Jonas"),
        msg("demo-2-m2", "demo-2", "outgoing", dayAgo(1, 190), "a spike on a side branch, text only", status = "read"),
        msg("demo-2-m3", "demo-2", "outgoing", at(95), "Release notes are in the repo, not in the chat.", status = "read"),
    )

    private fun tomas(): List<Message> = listOf(
        msg("demo-3-m1", "demo-3", "outgoing", dayAgo(2, 40), "sending the screenshot in a second", status = "read"),
        msg(
            "demo-3-m2",
            "demo-3",
            "incoming",
            dayAgo(2, 30),
            "",
            kind = "image",
            media = MediaRef(
                id = "demo-media-1",
                kind = "image",
                mimeType = "image/jpeg",
                fileName = "screenshot.jpg",
                sizeBytes = 284_310,
                width = 1080,
                height = 2400,
                durationMs = null,
                thumbnailAvailable = true,
                viewOnce = false,
            ),
        ),
    )

    private fun msg(
        id: String,
        chatId: String,
        direction: String,
        timestamp: String,
        text: String,
        status: String = "read",
        sender: String? = null,
        kind: String = "text",
        media: MediaRef? = null,
    ) = Message(
        id = id,
        chatId = chatId,
        senderId = if (direction == "outgoing") "me" else (sender ?: "marta"),
        senderName = sender,
        direction = direction,
        kind = kind,
        text = text,
        timestamp = timestamp,
        status = status,
        deleted = false,
        media = media,
    )
}
