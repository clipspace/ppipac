package dev.halo.newdesign.data

data class Message(
    val id: String,
    val fromMe: Boolean,
    val text: String,
    val time: String,
    val sender: String? = null,
    val reaction: String? = null,
    val replyTo: String? = null,
)

data class Chat(
    val id: String,
    val name: String,
    val initials: String,
    val accent: Int,
    val online: Boolean,
    val unread: Int,
    val muted: Boolean,
    val status: String,
    val time: String,
    val messages: List<Message>,
)

data class Story(
    val id: String,
    val name: String,
    val initials: String,
    val accent: Int,
    val seen: Boolean,
)

data class Post(
    val id: String,
    val author: String,
    val handle: String,
    val initials: String,
    val accent: Int,
    val time: String,
    val media: String,
    val caption: String,
    val likes: Int,
    val liked: Boolean,
)

/** Invented demo content for the clickable showcase. Replaced by the Rust backend. */
object MockData {
    val chats: List<Chat> = listOf(
        Chat(
            id = "mira", name = "Mira", initials = "M", accent = 1, online = true,
            unread = 2, muted = false, status = "online", time = "09:41",
            messages = listOf(
                Message("m1", false, "Morning! Did you see the sunrise over the harbour?", "09:32"),
                Message("m2", false, "the harbour photo turned out great", "09:33"),
                Message("m3", true, "Just opened it. That light is unreal.", "09:38"),
                Message("m4", true, "Saving it for the feed.", "09:38", reaction = "❤️"),
                Message("m5", false, "Send me the edit when it's up!", "09:40"),
            ),
        ),
        Chat(
            id = "design-crew", name = "Design crew", initials = "DC", accent = 3, online = false,
            unread = 0, muted = false, status = "5 members", time = "08:55",
            messages = listOf(
                Message("d1", false, "New shell looks clean. Are we keeping the dock at the bottom?", "08:41", sender = "Tereza"),
                Message("d2", true, "Yes — one-handed reach matters more than a top bar.", "08:44"),
                Message("d3", false, "Rounded corners: 20 on bubbles, 14 on the rail buttons?", "08:50", sender = "Ondra"),
                Message("d4", false, "14 is the number.", "08:55", sender = "Ondra"),
            ),
        ),
        Chat(
            id = "tomas", name = "Tomáš", initials = "T", accent = 2, online = false,
            unread = 0, muted = false, status = "last seen 2 h ago", time = "Yesterday",
            messages = listOf(
                Message("t1", false, "Coffee on Friday? There's a new place by the river.", "18:02"),
                Message("t2", true, "Friday at six works", "18:09"),
                Message("t3", false, "Perfect, see you there.", "18:10"),
            ),
        ),
        Chat(
            id = "halo", name = "Halo", initials = "H", accent = 5, online = true,
            unread = 1, muted = false, status = "service · connected", time = "Yesterday",
            messages = listOf(
                Message("h1", false, "WhatsApp, Telegram and Matrix are connected.", "17:20"),
                Message("h2", false, "3 accounts are in sync. Nothing needs your attention.", "17:20"),
            ),
        ),
        Chat(
            id = "family", name = "Family", initials = "F", accent = 4, online = false,
            unread = 0, muted = true, status = "4 members", time = "Mon",
            messages = listOf(
                Message("f1", false, "photos from Sunday are in the album", "19:15", sender = "Mum"),
                Message("f2", true, "Found them, thank you! ❤️", "19:40"),
            ),
        ),
    )

    val stories: List<Story> = listOf(
        Story("s1", "Your story", "J", 0, true),
        Story("s2", "Mira", "M", 1, false),
        Story("s3", "Tomáš", "T", 2, false),
        Story("s4", "Nora", "N", 0, true),
        Story("s5", "Ondra", "O", 3, false),
        Story("s6", "Tereza", "T", 5, true),
    )

    val posts: List<Post> = listOf(
        Post("p1", "Mira", "@mira", "M", 1, "2 h ago", "dusk", "Last light over the ridge. No filter needed.", 24, false),
        Post("p2", "Tomáš", "@tomas", "T", 2, "5 h ago", "harbor", "Early ferry across the bay before work.", 41, true),
        Post("p3", "Nora", "@nora", "N", 0, "Yesterday", "paper", "Sketching the new layout on paper first. Always.", 17, false),
    )
}
