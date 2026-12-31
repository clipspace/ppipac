package dev.orbit.showcase.data

import androidx.compose.runtime.Immutable

/** Pure, framework-free models for the Orbit showcase. Mirrors the shared fixtures contract. */
@Immutable
data class OrbitUser(
    val id: String,
    val name: String,
    val handle: String,
    val initials: String,
    val colorKey: Int,
    val bio: String = "",
    val followers: Int = 0,
    val following: Int = 0,
    val online: Boolean = false,
    val lastSeen: String? = null,
    val photo: String? = null,
)

@Immutable
data class Capabilities(
    val send: Boolean = true,
    val edit: Boolean = true,
    val delete: Boolean = true,
    val react: Boolean = true,
    val poll: Boolean = true,
    val vote: Boolean = true,
    val call: Boolean = true,
    val story: Boolean = true,
    val media: Boolean = true,
)

enum class PreviewKind { TEXT, MEDIA, VOICE, POLL, DRAFT, OUTBOX }

@Immutable
data class Chat(
    val id: String,
    val kind: String,
    val title: String?,
    val members: List<String>,
    val pinned: Boolean = false,
    val muted: Boolean = false,
    val unread: Int = 0,
    val lastMessageAt: String,
    val preview: String,
    val previewKind: PreviewKind = PreviewKind.TEXT,
    val capabilities: Capabilities = Capabilities(),
    val typing: Boolean = false,
    val archived: Boolean = false,
)

enum class MessageKind { TEXT, IMAGE, ALBUM, REEL, VOICE, POLL, STORY_REPLY, DELETED, LOCATION, CONTACT, DOCUMENT, STICKER }

@Immutable
data class LinkPreviewData(val url: String, val title: String, val domain: String, val photo: String? = null)

@Immutable
data class LocationData(
    val name: String,
    val address: String,
    val live: Boolean = false,
    val lat: Double = 50.0875,
    val lng: Double = 14.4213,
    val photo: String? = "lake",
)

@Immutable
data class ContactData(val name: String, val phone: String, val initials: String, val colorKey: Int = 2, val handle: String = "")

@Immutable
data class DocumentData(val name: String, val size: String, val kind: String = "PDF")

enum class MessageStatus { SENDING, SENT, DELIVERED, READ, FAILED }

@Immutable
data class Reaction(val emoji: String, val count: Int, val me: Boolean = false)

@Immutable
data class ReplyRef(val id: String, val authorName: String, val preview: String)

@Immutable
data class PollOption(val id: String, val label: String, val votes: Int)

@Immutable
data class Poll(
    val id: String,
    val question: String,
    val options: List<PollOption>,
    val multiple: Boolean = false,
    val myVotes: Set<String> = emptySet(),
    val closesIn: String = "1 day",
    val closed: Boolean = false,
) {
    val totalVotes: Int get() = options.sumOf { it.votes }
}

@Immutable
data class VoiceNote(
    val durMs: Int = 12_000,
    val bars: List<Float> = DEFAULT_BARS,
    val progress: Float = 0f,
    val playing: Boolean = false,
    val speed: Float = 1f,
) {
    val label: String get() = "%d:%02d".format(durMs / 1000 / 60, (durMs / 1000) % 60)

    companion object {
        val DEFAULT_BARS = listOf(
            0.25f, 0.5f, 0.35f, 0.7f, 0.9f, 0.55f, 0.4f, 0.8f, 0.65f, 0.3f, 0.75f, 0.95f,
            0.6f, 0.45f, 0.7f, 0.5f, 0.85f, 0.4f, 0.6f, 0.3f, 0.55f, 0.75f, 0.5f, 0.35f,
            0.65f, 0.45f, 0.3f, 0.5f,
        )
    }
}

@Immutable
data class Message(
    val id: String,
    val clientId: String,
    val chatId: String,
    val authorId: String,
    val body: String,
    val kind: MessageKind = MessageKind.TEXT,
    val replyTo: ReplyRef? = null,
    val photos: List<String> = emptyList(),
    val reelId: String? = null,
    val poll: Poll? = null,
    val voice: VoiceNote? = null,
    val reactions: List<Reaction> = emptyList(),
    val status: MessageStatus = MessageStatus.READ,
    val sentAt: String = "",
    val editedAt: String? = null,
    val uploadProgress: Float? = null,
    val viewOnce: Boolean = false,
    val opened: Boolean = false,
    val linkPreview: LinkPreviewData? = null,
    val location: LocationData? = null,
    val contact: ContactData? = null,
    val document: DocumentData? = null,
    val sticker: String? = null,
    val pinned: Boolean = false,
    val scheduledFor: String? = null,
    val forwardedFrom: String? = null,
    val threadCount: Int = 0,
) {
    val isMine: Boolean get() = authorId == ME
    val isSystem: Boolean get() = authorId == "system"
    /** Swipe-to-reply is disabled on media, album and reel-card bubbles. */
    val canSwipeReply: Boolean
        get() = kind == MessageKind.TEXT || kind == MessageKind.POLL ||
            kind == MessageKind.VOICE || kind == MessageKind.STORY_REPLY ||
            kind == MessageKind.LOCATION || kind == MessageKind.CONTACT || kind == MessageKind.DOCUMENT

    companion object {
        const val ME = "me"
    }
}

@Immutable
data class StoryItem(
    val id: String,
    val photo: String,
    val durMs: Int = 5_000,
    val caption: String = "",
    val seen: Boolean = false,
)

@Immutable
data class Story(
    val id: String,
    val userId: String,
    val items: List<StoryItem>,
    val isOwn: Boolean = false,
    val addedAgo: String = "2 h",
) {
    val allSeen: Boolean get() = items.all { it.seen }
}

@Immutable
data class Post(
    val id: String,
    val authorId: String,
    val photos: List<String>,
    val caption: String,
    val likes: Int,
    val liked: Boolean = false,
    val comments: Int,
    val saved: Boolean = false,
    val createdAt: String,
    val chatId: String? = null,
)

@Immutable
data class Reel(
    val id: String,
    val authorId: String,
    val poster: String,
    val caption: String,
    val audio: String,
    val likes: Int,
    val liked: Boolean = false,
    val comments: Int,
    val shares: Int,
    val saved: Boolean = false,
    val durMs: Int = 14_000,
    val chatId: String? = null,
)

@Immutable
data class CallLog(
    val id: String,
    val chatId: String,
    val userId: String,
    val dir: String, // "in" | "out" | "missed"
    val state: String, // "ended" | "missed" | "failed"
    val startedAt: String,
    val durSec: Int,
)

@Immutable
data class Call(
    val id: String,
    val chatId: String,
    val peerId: String,
    val dir: String, // "in" | "out"
    val state: String, // "ringing" | "connecting" | "active" | "ended" | "failed"
    val durSec: Int = 0,
    val muted: Boolean = false,
    val speaker: Boolean = false,
)

/** UI data state used by every screen (dev-state panel switches it). */
enum class DataState { LOADING, READY, EMPTY, ERROR, OFFLINE }

enum class ThemeMode { SYSTEM, LIGHT, DARK }

enum class BubbleDensity { COMFORTABLE, COMPACT }

@Immutable
data class SearchResults(
    val people: List<OrbitUser> = emptyList(),
    val chats: List<Chat> = emptyList(),
    val posts: List<Post> = emptyList(),
    val reels: List<Reel> = emptyList(),
) {
    val isEmpty: Boolean get() = people.isEmpty() && chats.isEmpty() && posts.isEmpty() && reels.isEmpty()
}
