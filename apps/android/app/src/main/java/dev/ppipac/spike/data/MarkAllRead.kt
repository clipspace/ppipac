package dev.ppipac.spike.data

/**
 * Decisions behind the inbox "Mark all as read" action, from
 * `apps/mobile/lib/mark-all-read.ts`.
 *
 * The server clears ppipac's own unread counters and never forwards a read
 * receipt to a network. The inbox has no source filter, so the action always
 * clears everything; `POST /chats/read` still accepts one optional bridge
 * source for other surfaces, but nothing here narrows the call.
 */

data class MarkAllReadAction(val label: String, val cancel: Boolean = false)

data class MarkAllReadDialog(
    val title: String,
    val message: String,
    val actions: List<MarkAllReadAction>,
) {
    /** The primary action; the request runs only from this one. */
    val confirm: MarkAllReadAction get() = actions.first { !it.cancel }

    /** Cancel carries no handler: dismissing never issues a request. */
    val cancel: MarkAllReadAction get() = actions.first { it.cancel }
}

/** The confirmation the inbox shows before clearing unread counts. */
fun planMarkAllRead(): MarkAllReadDialog = MarkAllReadDialog(
    title = "Mark all as read?",
    message = "This clears the unread count on every chat in ppipac. Nothing is marked read on the other side.",
    actions = listOf(
        MarkAllReadAction("Cancel", cancel = true),
        MarkAllReadAction("Mark all read"),
    ),
)

/** Adapt the mark-all-read plan to the shared dialog request model. */
fun MarkAllReadDialog.toDialogRequest(onConfirm: () -> Unit): DialogRequest = DialogRequest(
    title = title,
    message = message,
    actions = actions.map { action ->
        DialogAction(
            label = action.label,
            onPress = if (action === confirm) onConfirm else null,
            cancel = action.cancel,
        )
    },
)

/** The receipt line shown under the header after `POST /chats/read`. */
fun markAllReadText(count: Int): String = when (count) {
    0 -> "Nothing was unread."
    1 -> "1 chat marked read."
    else -> "$count chats marked read."
}

/**
 * Fold the chats returned by the endpoint into the inbox rows, like
 * `applyReadChats()` in `lib/mark-all-read.ts`: rows keep their last message
 * facts (the preview and its glyph/receipt marks) and the response only
 * updates the chat counters. A chat the inbox had not cached yet is added with
 * no last message. The list stays newest activity first, then alphabetical.
 */
fun applyReadChats(rows: List<Chat>, chats: List<Chat>): List<Chat> {
    if (chats.isEmpty()) return rows
    val next = rows.toMutableList()
    for (chat in chats) {
        val index = next.indexOfFirst { it.id == chat.id }
        if (index < 0) {
            next.add(chat)
        } else {
            val existing = next[index]
            next[index] = chat.copy(
                preview = existing.preview,
                lastMessageId = existing.lastMessageId,
                lastDirection = existing.lastDirection,
                lastKind = existing.lastKind,
                lastMediaKind = existing.lastMediaKind,
                lastHasPoll = existing.lastHasPoll,
                lastStatus = existing.lastStatus,
                lastMessageText = existing.lastMessageText,
                lastMessageTimestamp = existing.lastMessageTimestamp,
            )
        }
    }
    return next.sortedWith(
        compareByDescending<Chat> { parseInstant(it.lastMessageAt)?.toEpochMilli() ?: -1L }
            .thenBy { it.title },
    )
}
