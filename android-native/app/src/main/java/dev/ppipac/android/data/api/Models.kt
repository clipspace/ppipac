//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android.data.api

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * Wire models for the ppipac public API (packages/contracts).
 *
 * Names stay in snake_case via @SerialName so the JSON is the contract; the
 * Kotlin properties are the only place that renames anything.
 */
val PpipacJson: Json = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
    encodeDefaults = false
    coerceInputValues = true
}

@Serializable
data class Health(val status: String = "", val version: String = "")

@Serializable
data class ApiErrorBody(val code: String = "", val message: String = "")

@Serializable
data class ApiErrorEnvelope(val error: ApiErrorBody)

@Serializable
data class User(
    val id: String = "",
    val username: String = "",
    @SerialName("storage_mode") val storageMode: String = "plain",
    val role: String? = null,
    @SerialName("created_at") val createdAt: String = "",
)

@Serializable
data class VaultKdf(
    val algo: String = "",
    @SerialName("kek_source") val kekSource: String? = null,
    @SerialName("salt_b64") val saltB64: String = "",
    @SerialName("m_cost") val mCost: Int = 0,
    @SerialName("t_cost") val tCost: Int = 0,
    @SerialName("p_cost") val pCost: Int = 0,
)

@Serializable
data class Vault(
    val version: Int = 1,
    val mode: String = "plain",
    val kdf: VaultKdf? = null,
    @SerialName("wrapped_dek_b64") val wrappedDekB64: String? = null,
    @SerialName("verifier_b64") val verifierB64: String? = null,
) {
    val isEncrypted: Boolean get() = mode == "encrypted"
    val secretKind: String get() = if (kdf?.kekSource == "password") "password" else "pin"
}

@Serializable
data class LoginRequest(val username: String, val password: String)

@Serializable
data class LoginResponse(
    val user: User,
    val token: String,
    val vault: Vault? = null,
)

@Serializable
data class SessionResponse(
    val user: User,
    @SerialName("expires_at") val expiresAt: String = "",
    val locked: Boolean = false,
)

@Serializable
data class UnlockRequest(@SerialName("dek_b64") val dekB64: String)

@Serializable
data class OkResponse(val ok: Boolean = true)

@Serializable
data class Chat(
    val id: String = "",
    val title: String = "",
    val kind: String = "unknown",
    @SerialName("avatar_url") val avatarUrl: String? = null,
    @SerialName("last_message_at") val lastMessageAt: String? = null,
    @SerialName("unread_count") val unreadCount: Int = 0,
    val archived: Boolean = false,
    val muted: Boolean = false,
    val source: String = "local",
    @SerialName("account_id") val accountId: String? = null,
    val pinned: Boolean = false,
    val labels: List<String> = emptyList(),
    val draft: String? = null,
    @SerialName("snoozed_until") val snoozedUntil: String? = null,
    @SerialName("last_message_preview") val lastMessagePreview: String? = null,
) {
    val isGroup: Boolean get() = kind == "group" || kind == "channel"
}

@Serializable
data class ChatsResponse(val chats: List<Chat> = emptyList())

@Serializable
data class Reaction(
    val emoji: String = "",
    @SerialName("sender_id") val senderId: String = "",
    val timestamp: String = "",
)

@Serializable
data class MediaRef(
    val id: String = "",
    val kind: String = "document",
    @SerialName("mime_type") val mimeType: String = "",
    @SerialName("file_name") val fileName: String? = null,
    @SerialName("size_bytes") val sizeBytes: Long = 0,
    val width: Int? = null,
    val height: Int? = null,
    @SerialName("duration_ms") val durationMs: Long? = null,
    @SerialName("thumbnail_available") val thumbnailAvailable: Boolean = false,
)

@Serializable
data class Message(
    val id: String = "",
    @SerialName("chat_id") val chatId: String = "",
    @SerialName("sender_id") val senderId: String = "",
    @SerialName("sender_name") val senderName: String? = null,
    val direction: String = "incoming",
    val kind: String = "text",
    val text: String? = null,
    val media: MediaRef? = null,
    val timestamp: String = "",
    @SerialName("edited_at") val editedAt: String? = null,
    val deleted: Boolean = false,
    @SerialName("deleted_at") val deletedAt: String? = null,
    @SerialName("deleted_reason") val deletedReason: String? = null,
    @SerialName("view_once") val viewOnce: Boolean = false,
    @SerialName("viewed_at") val viewedAt: String? = null,
    @SerialName("reply_to") val replyTo: String? = null,
    val reactions: List<Reaction> = emptyList(),
    val status: String = "sent",
    @SerialName("raw_metadata") val rawMetadata: kotlinx.serialization.json.JsonObject? = null,
    @SerialName("revealed_at") val revealedAt: String? = null,
    val starred: Boolean = false,
    @SerialName("thread_id") val threadId: String? = null,
    val source: String? = null,
    @SerialName("account_id") val accountId: String? = null,
) {
    val isOutgoing: Boolean get() = direction == "outgoing"
}

@Serializable
data class MessagePage(
    val messages: List<Message> = emptyList(),
    @SerialName("has_more") val hasMore: Boolean = false,
    @SerialName("next_cursor") val nextCursor: String? = null,
)

@Serializable
data class MessageCreate(val text: String)

@Serializable
data class ReactRequest(val emoji: String, val remove: Boolean? = null)
