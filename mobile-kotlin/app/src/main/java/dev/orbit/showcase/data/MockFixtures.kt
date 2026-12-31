package dev.orbit.showcase.data

/**
 * Static demo fixtures for the Orbit showcase (local photos only, no network).
 * Shapes mirror the shared JSON contract so the same data can later be served
 * by the standalone Rust backend.
 */
object MockFixtures {
    const val ME = "u_me"

    val me = OrbitUser(
        id = ME, name = "Adam Novák", handle = "@adam", initials = "AN", colorKey = 3,
        bio = "Building a calmer place for chats, photos and short video. Prague.",
        followers = 348, following = 192,
    )

    val users: List<OrbitUser> = listOf(
        me,
        OrbitUser("u_mira", "Mira Horáková", "@mira", "MH", 1, "Analogue light, long walks, good coffee.", 1284, 310, online = true, lastSeen = "online"),
        OrbitUser("u_tomas", "Tomáš Král", "@tomas", "TK", 2, "Ferries, film cameras, Friday coffee.", 642, 188, online = false, lastSeen = "last seen 2 h ago"),
        OrbitUser("u_anna", "Anna Dvořáková", "@anna", "AD", 3, "Trails and quiet mornings.", 2180, 420, online = true, lastSeen = "online"),
        OrbitUser("u_david", "David Šimek", "@david", "DŠ", 4, "Coastline weather watcher.", 510, 231, online = false, lastSeen = "last seen yesterday"),
        OrbitUser("u_petra", "Petra Nová", "@petra", "PN", 5, "Pour-over experiments and slow breakfasts.", 880, 298, online = true, lastSeen = "online"),
        OrbitUser("u_lukas", "Lukáš Beneš", "@lukas", "LB", 6, "Reads by water.", 395, 170, online = false, lastSeen = "last seen 5 h ago"),
        OrbitUser("u_klub", "Klub čtenářů", "@klubctenaru", "KČ", 3, "A monthly book club.", 240, 12, lastSeen = "6 members"),
    )

    val stories: List<Story> = listOf(
        Story(
            "s_me", ME, isOwn = true, addedAgo = "just now",
            items = listOf(
                StoryItem("si_me1", "valley", 5000, "Morning from the ridge.", seen = true),
                StoryItem("si_me2", "cafe", 5000, "Then coffee.", seen = true),
            ),
        ),
        Story(
            "s_mira", "u_mira", addedAgo = "2 h",
            items = listOf(
                StoryItem("si_m1", "fjord", 5000, "Fjord at first light."),
                StoryItem("si_m2", "latte", 4000, "Breakfast number two."),
            ),
        ),
        Story("s_tomas", "u_tomas", addedAgo = "3 h", items = listOf(StoryItem("si_t1", "reel_waves", 5000, "Rough crossing."))),
        Story(
            "s_anna", "u_anna", addedAgo = "5 h",
            items = listOf(
                StoryItem("si_a1", "story_david", 5000, "Ridge trail, mile four.", seen = true),
                StoryItem("si_a2", "road", 5000, "The long way home.", seen = true),
            ),
        ),
        Story("s_david", "u_david", addedAgo = "7 h", items = listOf(StoryItem("si_d1", "sq_fjord", 5000, "Harbour watch."))),
        Story("s_petra", "u_petra", addedAgo = "9 h", items = listOf(StoryItem("si_p1", "pourover", 5000, "18 g, 300 ml, 2:45."))),
        Story("s_lukas", "u_lukas", addedAgo = "11 h", items = listOf(StoryItem("si_l1", "lake", 5000, "Chapter twelve by the lake."))),
        Story("s_klub", "u_klub", addedAgo = "1 d", items = listOf(StoryItem("si_k1", "sq_deer", 5000, "Book club picks are open."))),
    )

    val posts: List<Post> = listOf(
        Post("p1", "u_mira", listOf("fjord"), "First light over the fjord. Worth the 5am alarm.", 128, false, 14, false, "2 h", chatId = "mira"),
        Post("p2", "u_tomas", listOf("cafe", "latte", "pourover"), "Slow morning at the new place by the river.", 64, false, 7, false, "4 h", chatId = "tomas"),
        Post("p3", "u_anna", listOf("valley"), "The ridge trail in one frame. No filter.", 203, true, 21, true, "6 h", chatId = "anna"),
        Post("p4", "u_david", listOf("lighthouse", "reel_waves"), "Storm rolling in off the point.", 87, false, 5, false, "Yesterday", chatId = "david"),
        Post("p5", "u_petra", listOf("sq_latte"), "18 g in, 300 ml out. Tuesday sorted.", 42, false, 3, true, "Yesterday", chatId = "petra"),
        Post("p6", "u_lukas", listOf("lake"), "Reading by the water until the light went.", 71, false, 9, false, "2 days"),
    )

    val reels: List<Reel> = listOf(
        Reel("r1", "u_mira", "reel_golden", "Golden hour on the ridge. Sound on.", "Original audio", 320, false, 24, 12, false, 14_000, "mira"),
        Reel("r2", "u_tomas", "reel_falls", "Three hours up, ten seconds of water.", "River noise", 188, false, 11, 5, false, 12_000, "tomas"),
        Reel("r3", "u_david", "reel_waves", "Wind, salt, nothing else.", "Coast", 240, true, 18, 9, true, 15_000, "david"),
        Reel("r4", "u_anna", "reel_concert", "Encore from the front row.", "Live session", 410, false, 32, 21, false, 11_000, "anna"),
        Reel("r5", "u_petra", "reel_paddle", "Still water before breakfast.", "Paddle", 156, false, 8, 4, false, 13_000, "petra"),
    )

    val callLogs: List<CallLog> = listOf(
        CallLog("cl1", "mira", "u_mira", "in", "ended", "Today, 09:12", 214),
        CallLog("cl2", "tomas", "u_tomas", "out", "ended", "Today, 08:30", 62),
        CallLog("cl3", "anna", "u_anna", "missed", "missed", "Yesterday, 19:40", 0),
        CallLog("cl4", "petra", "u_petra", "out", "ended", "Yesterday, 14:05", 480),
        CallLog("cl5", "mira", "u_mira", "in", "ended", "Mon, 18:22", 125),
        CallLog("cl6", "tomas", "u_tomas", "out", "failed", "Mon, 10:15", 0),
    )

    private val allCaps = Capabilities()
    private val noCall = allCaps.copy(call = false)
    private val groupNoPoll = allCaps.copy(poll = false, vote = false)

    private fun todayMessage(id: String, chatId: String) = Message(
        id = id, clientId = id, chatId = chatId, authorId = "system",
        body = "Today", kind = MessageKind.TEXT, sentAt = "Today",
    )

    private fun msg(
        id: String,
        chatId: String,
        authorId: String,
        body: String = "",
        kind: MessageKind = MessageKind.TEXT,
        sentAt: String = "",
        replyTo: ReplyRef? = null,
        photos: List<String> = emptyList(),
        reelId: String? = null,
        poll: Poll? = null,
        voice: VoiceNote? = null,
        reactions: List<Reaction> = emptyList(),
        status: MessageStatus = MessageStatus.READ,
        uploadProgress: Float? = null,
    ) = Message(
        id = id, clientId = id, chatId = chatId, authorId = authorId, body = body, kind = kind,
        replyTo = replyTo, photos = photos, reelId = reelId, poll = poll, voice = voice,
        reactions = reactions, status = status, sentAt = sentAt, uploadProgress = uploadProgress,
    )

    val chats: List<Chat> = listOf(
        Chat(
            id = "mira", kind = "dm", title = "Mira", members = listOf(ME, "u_mira"),
            pinned = true, unread = 2, lastMessageAt = "09:41", preview = "Harbour market, obviously.",
            previewKind = PreviewKind.TEXT, capabilities = allCaps, typing = true,
        ),
        Chat(
            id = "klub", kind = "group", title = "Klub čtenářů", members = listOf(ME, "u_klub", "u_anna", "u_lukas", "u_petra"),
            unread = 3, lastMessageAt = "08:55", preview = "Ema: Next pick? Something short for December.",
            previewKind = PreviewKind.TEXT, capabilities = groupNoPoll,
        ),
        Chat(
            id = "anna", kind = "dm", title = "Anna", members = listOf(ME, "u_anna"),
            muted = true, unread = 1, lastMessageAt = "08:41", preview = "It's the ridge above the lake. Go early.",
            previewKind = PreviewKind.TEXT, capabilities = allCaps,
        ),
        Chat(
            id = "tomas", kind = "dm", title = "Tomáš", members = listOf(ME, "u_tomas"),
            lastMessageAt = "Yesterday", preview = "Sending when online",
            previewKind = PreviewKind.OUTBOX, capabilities = allCaps,
        ),
        Chat(
            id = "david", kind = "dm", title = "David", members = listOf(ME, "u_david"),
            lastMessageAt = "Yesterday", preview = "You: Sending it now.",
            previewKind = PreviewKind.TEXT, capabilities = noCall,
        ),
        Chat(
            id = "petra", kind = "dm", title = "Petra", members = listOf(ME, "u_petra"),
            lastMessageAt = "Mon", preview = "Coffee this week?", previewKind = PreviewKind.TEXT,
            capabilities = allCaps,
        ),
    )

    val messages: List<Message> = listOf(
        // Mira: text, reply, reaction, album, reel card, voice note, poll, deleted, outbox typing.
        todayMessage("m_date", "mira"),
        msg("m1", "mira", "u_mira", "Morning! Did you see the sunrise over the harbour?", sentAt = "09:32"),
        msg("m2", "mira", "u_mira", "The light was unreal. Sending the whole album.", sentAt = "09:33"),
        msg("m3", "mira", "u_mira", kind = MessageKind.ALBUM, photos = listOf("fjord", "lake", "lighthouse", "valley"), sentAt = "09:33"),
        msg(
            "m4", "mira", "me", "Saving the first one for the feed.", sentAt = "09:36",
            replyTo = ReplyRef("m2", "Mira", "The light was unreal. Sending the whole album."),
            reactions = listOf(Reaction("❤️", 1, me = true)), status = MessageStatus.READ,
        ),
        msg("m5", "mira", "u_mira", "Send me the edit when it's up!", sentAt = "09:38", reactions = listOf(Reaction("🔥", 1))),
        msg("m6", "mira", "me", kind = MessageKind.VOICE, voice = VoiceNote(durMs = 12_000), sentAt = "09:39", status = MessageStatus.READ),
        msg("m7", "mira", "me", "This one is worth a watch", kind = MessageKind.REEL, reelId = "r1", sentAt = "09:40", status = MessageStatus.READ),
        msg(
            "m8", "mira", "u_mira", kind = MessageKind.POLL, sentAt = "09:41",
            poll = Poll(
                id = "poll1", question = "Where should we go Saturday?",
                options = listOf(
                    PollOption("o1", "Harbour market", 5),
                    PollOption("o2", "Ridge trail", 4),
                    PollOption("o3", "Cinema", 2),
                    PollOption("o4", "Cafe", 1),
                ),
                multiple = false, myVotes = emptySet(), closesIn = "1 day",
            ),
        ),
        msg("m9", "mira", "me", "Harbour market, obviously.", sentAt = "09:42", status = MessageStatus.SENT),
        msg("m10", "mira", "me", "This message was deleted", kind = MessageKind.DELETED, sentAt = "09:43"),
        // Klub čtenářů group.
        todayMessage("k_date", "klub"),
        msg("k1", "klub", "u_anna", "Chapter six is the one. That last paragraph!", sentAt = "08:41"),
        msg("k2", "klub", "u_lukas", "Agreed. I finished it on the train.", sentAt = "08:44"),
        msg("k3", "klub", "u_klub", "Next pick? Something short for December.", sentAt = "08:55"),
        // Anna.
        todayMessage("a_date", "anna"),
        msg("a1", "anna", "me", "Where is this? Adding it to my list.", kind = MessageKind.STORY_REPLY, photos = listOf("story_david"), sentAt = "08:30", status = MessageStatus.READ),
        msg("a2", "anna", "u_anna", "It's the ridge above the lake. Go early.", sentAt = "08:41"),
        // Tomáš (outbox queued).
        todayMessage("t_date", "tomas"),
        msg("t1", "tomas", "u_tomas", "Coffee on Friday? There's a new place by the river.", sentAt = "18:02"),
        msg("t2", "tomas", "me", "Friday at six works", sentAt = "18:09", status = MessageStatus.READ),
        msg("t3", "tomas", "me", "Queued from the tunnel", sentAt = "18:10", status = MessageStatus.SENDING),
        // David (call disabled).
        todayMessage("d_date", "david"),
        msg("d1", "david", "u_david", "Can you send the address for Saturday?", sentAt = "17:20"),
        msg("d2", "david", "me", "Sending it now.", sentAt = "17:21", status = MessageStatus.READ),
        msg("d3", "david", "u_david", "Perfect, thanks.", sentAt = "17:22"),
        // Petra.
        todayMessage("p_date", "petra"),
        msg("pet1", "petra", "u_petra", "The pour-over recipe worked!", sentAt = "Mon, 16:05"),
        msg("pet2", "petra", "me", "Told you. 18 grams, 300 ml.", sentAt = "Mon, 16:07", status = MessageStatus.READ),
        msg("pet3", "petra", "u_petra", "Coffee this week?", sentAt = "Mon, 16:10"),
    )

    val savedReels: List<Reel> = reels.filter { it.saved }
    val savedPosts: List<Post> = posts.filter { it.saved }

    fun user(id: String): OrbitUser? = users.firstOrNull { it.id == id }
    fun chat(id: String): Chat? = chats.firstOrNull { it.id == id }
    fun reel(id: String): Reel? = reels.firstOrNull { it.id == id }
    fun messagesFor(chatId: String): List<Message> = messages.filter { it.chatId == chatId }
}
