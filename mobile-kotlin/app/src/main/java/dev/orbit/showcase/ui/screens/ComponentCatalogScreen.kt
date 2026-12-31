package dev.orbit.showcase.ui.screens
import dev.orbit.showcase.ui.theme.rememberOrbitHaptics
import dev.orbit.showcase.ui.theme.OrbitShapes
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.PrimerRequest
import dev.orbit.showcase.data.Reaction

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.material3.Text
import dev.orbit.showcase.data.BubbleDensity
import dev.orbit.showcase.data.Chat
import dev.orbit.showcase.data.Message
import dev.orbit.showcase.data.MessageKind
import dev.orbit.showcase.data.MessageStatus
import dev.orbit.showcase.data.MockFixtures
import dev.orbit.showcase.data.OrbitLogic
import dev.orbit.showcase.data.OrbitUser
import dev.orbit.showcase.data.Poll
import dev.orbit.showcase.data.Post
import dev.orbit.showcase.data.Reel
import dev.orbit.showcase.data.ReplyRef
import dev.orbit.showcase.data.ThemeMode
import dev.orbit.showcase.data.VoiceNote
import dev.orbit.showcase.ui.OrbitStore
import dev.orbit.showcase.ui.Route
import dev.orbit.showcase.ui.components.*

/**
 * Interactive "puzzle" catalog: every Orbit component rendered with live
 * variant toggles so it can be poked, compared in light/dark and copied.
 */
@Composable
fun ComponentCatalogScreen(store: OrbitStore) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    val haptics = rememberOrbitHaptics()
    val scope = rememberCoroutineScope()
    val users = remember { MockFixtures.users.associateBy { it.id } }
    val mira = users["u_mira"] ?: MockFixtures.users.first()
    val chat = remember {
        Chat("catalog", "dm", "Mira", listOf("u_me", "u_mira"), lastMessageAt = "now", preview = "Catalog demo")
    }

    var loading by remember { mutableStateOf(false) }
    var disabled by remember { mutableStateOf(false) }
    var inputText by remember { mutableStateOf("") }
    var searchText by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("orbit123") }
    var showPassword by remember { mutableStateOf(false) }
    var switchOn by remember { mutableStateOf(true) }
    var checked by remember { mutableStateOf(true) }
    var radioIndex by remember { mutableIntStateOf(1) }
    var slider by remember { mutableFloatStateOf(0.4f) }
    var segmented by remember { mutableIntStateOf(1) }
    var tabIndex by remember { mutableIntStateOf(0) }
    var chipIndex by remember { mutableIntStateOf(0) }
    var composerText by remember { mutableStateOf("") }
    var replyDemo by remember { mutableStateOf(false) }
    var poll by remember { mutableStateOf(MockFixtures.messagesFor("mira").first { it.poll != null }.poll!!) }
    var voteMessage by remember {
        mutableStateOf(MockFixtures.messagesFor("mira").first { it.poll != null })
    }
    var reactionMsg by remember {
        mutableStateOf(MockFixtures.messagesFor("mira").first { it.id == "m1" })
    }
    var voice by remember { mutableStateOf(VoiceNote(durMs = 12_000, progress = 0.35f)) }
    var liveLocation by remember { mutableStateOf(MockFixtures.messagesFor("mira").first().let { dev.orbit.showcase.data.LocationData("Harbour market", "Vltavská náplavka, Prague 2", live = true) }) }
    var gallerySelected by remember { mutableStateOf(listOf("fjord", "lake")) }
    var pickerSelected by remember { mutableStateOf(listOf("valley", "cafe")) }
    var pickerFilter by remember { mutableStateOf("Original") }
    var storyText by remember { mutableStateOf("Weekend on the ridge") }
    var storySticker by remember { mutableStateOf("🌿") }
    var trimRange by remember { mutableStateOf(0.15f..0.85f) }
    var toastVisible by remember { mutableStateOf(false) }
    var showComposerSheet by remember { mutableStateOf(false) }
    var showRecorder by remember { mutableStateOf(false) }
    var showVoiceRec by remember { mutableStateOf(false) }
    var showStickers by remember { mutableStateOf(false) }
    var showAttach by remember { mutableStateOf(false) }
    var demoCallActive by remember { mutableStateOf(false) }
    var demoStep by remember { mutableIntStateOf(0) }

    val allPhotos = remember { dev.orbit.showcase.ui.components.OrbitPhotos.allKeys }

    OrbitScaffold(
        title = "Component catalog",
        onBack = { store.pop() },
        actions = {
            OrbitIconButton(Glyph.Refresh, "Reset demo states", onClick = {
                loading = false; disabled = false; inputText = ""; searchText = ""
                haptics.tick(); store.showSnackbar("Catalog demo reset.")
            }, tint = c.text2)
        },
    ) {
        Column(
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp),
        ) {
            OrbitText(
                "Tap, toggle and type on every component. Screens compose these exact pieces; tweak params or tokens here to preview before editing a screen.",
                style = Orbit.type.bodySm,
                color = c.text2,
            )
            Spacer(Modifier.height(10.dp))
            OrbitText("Theme", style = Orbit.type.metaMedium, color = c.text3)
            Spacer(Modifier.height(4.dp))
            OrbitSegmented(
                options = listOf("System", "Light", "Dark"),
                selectedIndex = when (store.themeMode) { ThemeMode.SYSTEM -> 0; ThemeMode.LIGHT -> 1; else -> 2 },
                onSelect = { i ->
                    store.themeMode = when (i) { 0 -> ThemeMode.SYSTEM; 1 -> ThemeMode.LIGHT; else -> ThemeMode.DARK }
                    haptics.tick()
                },
            )
            Spacer(Modifier.height(4.dp))
            OrbitText(
                "Reduced motion: ${if (reduced) "on (fades or jump cuts)" else "off"} · Tokens: porcelain/graphite, cobalt #2457F5/#2F5CF0, 9 type sizes, 8 radii, d1 90ms to d5 420ms.",
                style = Orbit.type.caption, color = c.text3,
            )

            CatalogSection("Buttons", "OrbitButton + OrbitIconButton") {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OrbitChip("Loading", selected = loading, onClick = { loading = !loading })
                    OrbitChip("Disabled", selected = disabled, onClick = { disabled = !disabled })
                }
                Spacer(Modifier.height(8.dp))
                OrbitButton("Primary action", onClick = { haptics.confirm() }, loading = loading, enabled = !disabled, glyph = Glyph.Check)
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OrbitButton("Secondary", onClick = {}, kind = ButtonKind.SECONDARY, enabled = !disabled, modifier = Modifier.weight(1f))
                    OrbitButton("Destructive", onClick = {}, kind = ButtonKind.DESTRUCTIVE, enabled = !disabled, modifier = Modifier.weight(1f))
                }
                Spacer(Modifier.height(8.dp))
                OrbitButton("Text action", onClick = {}, kind = ButtonKind.TEXT, enabled = !disabled)
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    OrbitIconButton(Glyph.Heart, "Like", onClick = { haptics.tick() })
                    OrbitIconButton(Glyph.Bookmark, "Save", onClick = {}, filled = true, tint = c.cobaltText)
                    OrbitIconButton(Glyph.Share, "Share", onClick = {})
                    OrbitIconButton(Glyph.More, "More", onClick = {}, enabled = false)
                    OrbitBadge(3)
                    OrbitBadge(128)
                }
            }

            CatalogSection("Inputs & controls", "OrbitTextField, OrbitSearchField, OrbitSwitch, OrbitCheckbox, OrbitRadio, OrbitSlider") {
                OrbitTextField(
                    value = inputText, onValueChange = { inputText = it },
                    placeholder = "Type here", label = "Display name", leadingGlyph = Glyph.You,
                )
                Spacer(Modifier.height(8.dp))
                OrbitTextField(
                    value = "", onValueChange = {}, placeholder = "Field with error", label = "Handle",
                    error = "That handle is already taken.",
                )
                Spacer(Modifier.height(8.dp))
                OrbitTextField(
                    value = password, onValueChange = { password = it },
                    placeholder = "Password", label = "Password",
                    visualTransformation = if (showPassword) androidx.compose.ui.text.input.VisualTransformation.None else androidx.compose.ui.text.input.PasswordVisualTransformation(),
                    trailing = {
                        OrbitIconButton(
                            if (showPassword) Glyph.EyeOff else Glyph.Eye,
                            if (showPassword) "Hide password" else "Show password",
                            onClick = { showPassword = !showPassword }, iconSize = 20.dp, tint = c.text2,
                        )
                    },
                )
                Spacer(Modifier.height(8.dp))
                OrbitSearchField(value = searchText, onValueChange = { searchText = it }, placeholder = "Search Orbit")
                Spacer(Modifier.height(8.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    OrbitSwitch(checked = switchOn, onCheckedChange = { switchOn = it })
                    Spacer(Modifier.width(8.dp))
                    OrbitText("OrbitSwitch", style = Orbit.type.bodySm, color = c.text, modifier = Modifier.weight(1f))
                    OrbitCheckbox(checked = checked, onCheckedChange = { checked = it }, contentDescription = "Checkbox demo")
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    listOf("Option A", "Option B", "Option C").forEachIndexed { i, label ->
                        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(end = 4.dp)) {
                            OrbitRadio(selected = radioIndex == i, onClick = { radioIndex = i }, contentDescription = label)
                            OrbitText(label, style = Orbit.type.bodySm, color = c.text)
                        }
                    }
                }
                OrbitSlider(value = slider, onValueChange = { slider = it }, label = "Slider: ${(slider * 100).toInt()}%")
                OrbitSegmented(
                    options = listOf("Posts", "Reels", "Saved"),
                    selectedIndex = segmented, onSelect = { segmented = it },
                )
                Spacer(Modifier.height(6.dp))
                OrbitTabs(tabs = listOf("For you", "Following", "Local"), selectedIndex = tabIndex, onSelect = { tabIndex = it })
                Spacer(Modifier.height(4.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    listOf("All", "Photos", "Reels").forEachIndexed { i, label ->
                        OrbitChip(label, selected = chipIndex == i, onClick = { chipIndex = i }, glyph = if (chipIndex == i) Glyph.Check else null)
                    }
                }
            }

            CatalogSection("Feedback & states", "OrbitSkeleton, OrbitEmptyState, OrbitErrorState, OrbitOfflineBanner, OrbitToast, OrbitSpinner, OrbitKeyValue") {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    OrbitSkeleton(Modifier.size(40.dp), CircleShape)
                    OrbitSpinner(size = 20.dp)
                    OrbitBadge(7)
                    OrbitText("Skeleton, spinner, badge", style = Orbit.type.bodySm, color = c.text2)
                }
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OrbitButton("Show toast", onClick = { toastVisible = true }, kind = ButtonKind.SECONDARY, modifier = Modifier.weight(1f))
                    OrbitButton("Snackbar", onClick = { store.showSnackbar("Message archived.", "Undo") { store.showSnackbar("Restored.") } }, modifier = Modifier.weight(1f))
                }
                if (toastVisible) {
                    Spacer(Modifier.height(8.dp))
                    OrbitToast(message = "Back online.", actionLabel = "Dismiss", onAction = { toastVisible = false }, onDismiss = { toastVisible = false })
                }
                Spacer(Modifier.height(8.dp))
                OrbitOfflineBanner(onRetry = { store.showSnackbar("Retried.") })
                Spacer(Modifier.height(8.dp))
                Box(Modifier.fillMaxWidth().clip(OrbitShapes.bubble).background(c.surface).padding(4.dp)) {
                    OrbitEmptyState(
                        title = "Your feed is quiet", body = "Follow people or share your first post.",
                        glyph = Glyph.Users, primaryLabel = "Find people", onPrimary = { store.showSnackbar("Find people tapped.") },
                    )
                }
                Spacer(Modifier.height(8.dp))
                Box(Modifier.fillMaxWidth().clip(OrbitShapes.bubble).background(c.surface).padding(4.dp)) {
                    OrbitErrorState(
                        title = "Couldn't load chats.", body = "Check your connection and retry.",
                        onRetry = { store.showSnackbar("Retry tapped.") },
                    )
                }
                Spacer(Modifier.height(8.dp))
                OrbitKeyValue("Version", "0.2.0", tabular = true)
                OrbitKeyValue("Server", "Demo, local mock adapter")
            }

            CatalogSection("Messaging", "OrbitBubble, OrbitTypingBubble, OrbitPollCard, OrbitVoiceNote, OrbitChatRow, ReactionPill") {
                OrbitText("Incoming / outgoing with reply + status", style = Orbit.type.metaMedium, color = c.text3)
                Spacer(Modifier.height(6.dp))
                OrbitBubble(message = reactionMsg, chat = chat, users = users, onDoubleTap = {
                    reactionMsg = OrbitLogic.toggleReaction(reactionMsg, "❤️")
                }, onLongPress = { store.showSnackbar("Long-press opens the reaction tray in chat.") })
                Spacer(Modifier.height(8.dp))
                OrbitBubble(
                    message = Message(
                        id = "cat_out", clientId = "cat_out", chatId = "catalog", authorId = "me",
                        body = "Saving the first one for the feed.",
                        replyTo = ReplyRef("m2", "Mira", "The light was unreal. Sending the whole album."),
                        reactions = listOf(Reaction("❤️", 1, true)),
                        status = MessageStatus.READ, sentAt = "09:36",
                    ),
                    chat = chat, users = users,
                )
                Spacer(Modifier.height(8.dp))
                OrbitText("Rich formatting, link preview, forwarded", style = Orbit.type.metaMedium, color = c.text3)
                Spacer(Modifier.height(6.dp))
                OrbitBubble(
                    message = Message(
                        id = "cat_rich", clientId = "cat_rich", chatId = "catalog", authorId = "u_mira",
                        body = "Try *bold*, _italic_ and `inline code`. Check https://orbit.example/guide for the full route.",
                        linkPreview = dev.orbit.showcase.data.LinkPreviewData("https://orbit.example/guide", "Orbit guide", "orbit.example", "fjord"),
                        forwardedFrom = "Tomáš Král", status = MessageStatus.READ, sentAt = "09:38",
                        threadCount = 2,
                    ),
                    chat = chat, users = users,
                )
                Spacer(Modifier.height(8.dp))
                OrbitBubble(
                    message = Message(
                        id = "cat_code", clientId = "cat_code", chatId = "catalog", authorId = "me",
                        body = "```kotlin\nval orbit = OrbitTheme(dark = true)\n```", status = MessageStatus.SENT, sentAt = "09:39",
                    ),
                    chat = chat, users = users,
                )
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
                    OrbitTypingBubble(reducedMotion = reduced)
                    OrbitText("OrbitTypingBubble", style = Orbit.type.caption, color = c.text3)
                }
                Spacer(Modifier.height(8.dp))
                OrbitPollCard(
                    poll = poll, enabled = true,
                    onVote = { optionId ->
                        poll = OrbitLogic.vote(poll, optionId)
                        voteMessage = voteMessage.copy(poll = poll)
                    },
                )
                Spacer(Modifier.height(8.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.clip(OrbitShapes.bubble(false, true)).background(c.surface2).padding(6.dp)) {
                        OrbitVoiceNote(
                            voice = voice,
                            onToggle = { voice = voice.copy(playing = !voice.playing) },
                            onSeek = { f -> voice = voice.copy(progress = f) },
                            onSpeed = { voice = voice.copy(speed = when (voice.speed) { 1f -> 1.5f; 1.5f -> 2f; else -> 1f }) },
                        )
                    }
                }
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    ReactionPill(Reaction("❤️", 2, true), onClick = { haptics.tick() })
                    ReactionPill(Reaction("🔥", 1, false), onClick = { haptics.tick() })
                    ReactionPill(Reaction("😂", 4, false), onClick = { haptics.tick() })
                }
                Spacer(Modifier.height(8.dp))
                OrbitText("Swipe left for Pin/Archive, right for unread, long-press for menu", style = Orbit.type.caption, color = c.text3)
                Spacer(Modifier.height(6.dp))
                Box(Modifier.clip(OrbitShapes.bubble).background(c.surface)) {
                    OrbitChatRow(
                        chat = MockFixtures.chats.first().copy(unread = 2, typing = false),
                        user = mira,
                        onSelect = { store.showSnackbar("Chat row tapped.") },
                        onLongPress = { store.showSnackbar("Long-press menu opens here.") },
                        onArchive = { store.showSnackbar("Archived.") },
                    )
                }
                Spacer(Modifier.height(8.dp))
                OrbitText("OrbitComposer (floating glass)", style = Orbit.type.metaMedium, color = c.text3)
                Spacer(Modifier.height(6.dp))
                OrbitComposer(
                    value = composerText,
                    onValueChange = { composerText = it },
                    replyTitle = if (replyDemo) "Replying to Mira" else null,
                    replyPreview = if (replyDemo) "Send me the edit when it's up!" else null,
                    onCancelContext = { replyDemo = false },
                    onAttach = { showAttach = true },
                    onSticker = { showStickers = true },
                    onCamera = { showAttach = true },
                    onSend = { store.showSnackbar("Composer sent: $composerText"); composerText = "" },
                    onSchedule = { store.showSnackbar("Schedule sheet opens in chat.") },
                )
                Spacer(Modifier.height(4.dp))
                OrbitChip("Toggle reply bar", selected = replyDemo, onClick = { replyDemo = !replyDemo })
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OrbitButton("Stickers & GIF", onClick = { showStickers = true }, kind = ButtonKind.SECONDARY, modifier = Modifier.weight(1f))
                    OrbitButton("Attachment sheet", onClick = { showAttach = true }, kind = ButtonKind.SECONDARY, modifier = Modifier.weight(1f))
                }
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OrbitButton("Voice recorder", onClick = { showVoiceRec = true }, kind = ButtonKind.SECONDARY, modifier = Modifier.weight(1f))
                    OrbitButton("Mock camera", onClick = { showRecorder = true }, kind = ButtonKind.SECONDARY, modifier = Modifier.weight(1f))
                }
                Spacer(Modifier.height(8.dp))
                OrbitText("Location card (live)", style = Orbit.type.metaMedium, color = c.text3)
                Spacer(Modifier.height(6.dp))
                OrbitLocationCard(
                    location = liveLocation,
                    onOpenMap = { store.showSnackbar("Map opening is mocked in the demo.") },
                    onToggleLive = { liveLocation = liveLocation.copy(live = !liveLocation.live) },
                )
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    OrbitContactCard(dev.orbit.showcase.data.ContactData("Mira Horáková", "+420 601 234 567", "MH", 1, "@mira"), onMessage = { store.showSnackbar("Opens Mira chat.") })
                }
                OrbitDocumentCard(
                    document = dev.orbit.showcase.data.DocumentData("Trip notes.pdf", "248 KB", "PDF"),
                    onOpen = { store.showSnackbar("Previewing Trip notes.pdf (mock).") },
                    onDownload = { store.showSnackbar("Downloaded Trip notes.pdf (mock).") },
                )
                Spacer(Modifier.height(8.dp))
                OrbitLinkPreview(
                    preview = dev.orbit.showcase.data.LinkPreviewData("https://orbit.example/guide", "Orbit guide", "orbit.example", "fjord"),
                    onClick = { store.showSnackbar("Link opened (mock).") },
                )
                Spacer(Modifier.height(8.dp))
                OrbitText("Thread panel", style = Orbit.type.metaMedium, color = c.text3)
                Spacer(Modifier.height(6.dp))
                Box(Modifier.fillMaxWidth().clip(OrbitShapes.bubble).background(c.surface).padding(12.dp)) {
                    OrbitThreadPanel(
                        parent = MockFixtures.messagesFor("mira").first { it.id == "m1" },
                        users = users,
                        initialReplies = listOf(
                            Message("r1", "r1", "catalog", "me", "Saving it for the feed.", status = MessageStatus.READ, sentAt = "09:34"),
                            Message("r2", "r2", "catalog", "u_mira", "Send me the edit!", status = MessageStatus.READ, sentAt = "09:36"),
                        ),
                    )
                }
            }

            CatalogSection("Media & gallery", "OrbitStoryRing, OrbitMediaCard, OrbitReelCard, OrbitGalleryGrid, OrbitPhotoPicker, OrbitQrCode, OrbitStoryCanvas, OrbitTrimRange") {
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    MockFixtures.stories.take(4).forEach { story ->
                        val owner = users[story.userId] ?: store.me
                        OrbitStoryRing(story = story, user = owner, onClick = { store.showSnackbar(if (story.isOwn) "Own ring opens create story." else "Opens ${owner.name}'s story.") })
                    }
                }
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.Top) {
                    OrbitMediaCard(
                        photo = "fjord", authorName = "Mira Horáková", caption = "First light over the fjord.",
                        likes = 128, liked = false, onLike = { haptics.tick() }, onSave = { haptics.tick() },
                        modifier = Modifier.weight(1f),
                    )
                    Box(Modifier.weight(1f)) {
                        OrbitReelCard(
                            reel = MockFixtures.reels.first(),
                            onOpen = { store.showSnackbar("Opens Reels at r1.") },
                        )
                    }
                }
                Spacer(Modifier.height(8.dp))
                OrbitText("OrbitGalleryGrid (multi-select + select all)", style = Orbit.type.metaMedium, color = c.text3)
                Spacer(Modifier.height(6.dp))
                OrbitGalleryGrid(
                    photos = allPhotos.take(9),
                    selected = gallerySelected,
                    onToggle = { photo ->
                        gallerySelected = if (photo in gallerySelected) gallerySelected - photo else if (gallerySelected.size < 4) gallerySelected + photo else gallerySelected
                    },
                    onSelectAll = { gallerySelected = if (gallerySelected.size >= 4) emptyList() else allPhotos.take(4) },
                    onClearSelection = { gallerySelected = emptyList() },
                )
                Spacer(Modifier.height(10.dp))
                OrbitPhotoPicker(
                    options = allPhotos.take(9),
                    selected = pickerSelected,
                    onSelectedChange = { pickerSelected = it },
                    filter = pickerFilter,
                    onFilterChange = { pickerFilter = it },
                )
                Spacer(Modifier.height(10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    OrbitQrCode(data = "orbit://u/adam", size = 112.dp, caption = "orbit://u/adam")
                    Column {
                        OrbitText("Contact QR", style = Orbit.type.titleSm, color = c.text)
                        OrbitText("Deterministic mock QR drawn on Canvas. Used in profile share and contact exchange.", style = Orbit.type.caption, color = c.text2)
                    }
                }
                Spacer(Modifier.height(10.dp))
                OrbitText("Story canvas (drag and pinch overlay)", style = Orbit.type.metaMedium, color = c.text3)
                Spacer(Modifier.height(6.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    OrbitStoryCanvas(
                        photo = "valley", text = storyText, sticker = storySticker, filter = pickerFilter,
                        modifier = Modifier.width(180.dp),
                    )
                    Column(Modifier.weight(1f)) {
                        OrbitTextField(value = storyText, onValueChange = { storyText = it }, placeholder = "Story text", label = "Overlay text")
                        Spacer(Modifier.height(8.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            listOf("🌿", "✨", "🔥", "🦊").forEach { emoji ->
                                OrbitChip(emoji, selected = storySticker == emoji, onClick = { storySticker = emoji })
                            }
                        }
                        Spacer(Modifier.height(8.dp))
                        OrbitText("OrbitTrimRange (reel trim)", style = Orbit.type.metaMedium, color = c.text3)
                        OrbitTrimRange(range = trimRange, onRangeChange = { trimRange = it }, durationSec = 14)
                    }
                }
                Spacer(Modifier.height(10.dp))
                OrbitText("OrbitStoryViewer & OrbitReelViewer (embedded, interactive)", style = Orbit.type.metaMedium, color = c.text3)
                Spacer(Modifier.height(6.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    OrbitStoryViewer(
                        story = MockFixtures.stories[1], owner = mira,
                        modifier = Modifier.weight(1f).aspectRatio(9f / 16f),
                        onDismiss = { store.showSnackbar("Story dismissed.") },
                        onReply = { store.showSnackbar("Story reply: $it") },
                    )
                    OrbitReelViewer(
                        reel = MockFixtures.reels[1], author = users["u_tomas"] ?: mira,
                        modifier = Modifier.weight(1f).aspectRatio(9f / 16f),
                        onLike = { haptics.tick() },
                        onSave = { haptics.tick() },
                        onOpenChat = { store.showSnackbar("Open chat from reel.") },
                    )
                }
            }

            CatalogSection("Permission primer", "OrbitPermissionPrimer (notifications, camera, microphone, location, photos)") {
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    listOf("notifications", "camera", "microphone").forEach { type ->
                        OrbitChip(type.replaceFirstChar { it.uppercase() }, selected = demoStep == listOf("notifications", "camera", "microphone").indexOf(type), onClick = {
                            demoStep = listOf("notifications", "camera", "microphone").indexOf(type)
                            store.primer = PrimerRequest(type)
                        })
                    }
                }
                Spacer(Modifier.height(8.dp))
                OrbitText(
                    "In screens the primer appears as an overlay via store.requestPermission(type) { action } before camera, microphone, location and notifications are used.",
                    style = Orbit.type.caption, color = c.text3,
                )
                Box(Modifier.fillMaxWidth().clip(OrbitShapes.bubble).background(c.surface2).padding(12.dp), contentAlignment = Alignment.Center) {
                    OrbitPermissionPrimer(
                        type = listOf("notifications", "camera", "microphone")[demoStep.coerceIn(0, 2)],
                        onAllow = { store.showSnackbar("Permission granted (demo).") },
                        onDismiss = { store.showSnackbar("Permission dismissed.") },
                    )
                }
            }

            CatalogSection("Navigation, rows & toast", "OrbitListRow, OrbitSettingsRow, OrbitKeyValue, OrbitBottomDock preview, OrbitNavigationRail preview") {
                Column(Modifier.fillMaxWidth().clip(OrbitShapes.bubble).background(c.surface)) {
                    OrbitListRow(title = "Account", subtitle = "adam@orbit.app", glyph = Glyph.You, value = "Adam Novák")
                    OrbitListRow(title = "Appearance", subtitle = "System, light or dark", glyph = Glyph.Eye, value = "System", showDivider = true)
                    OrbitListRow(title = "Muted chats", glyph = Glyph.Mute, value = "1", showDivider = true)
                    OrbitListRow(title = "Sign out", glyph = Glyph.Logout, danger = true, onClick = { store.showSnackbar("Sign out is in Settings.") })
                }
                Spacer(Modifier.height(8.dp))
                SettingsRow(Glyph.Bell, "Notifications", value = "On")
                Spacer(Modifier.height(8.dp))
                Box(Modifier.fillMaxWidth().clip(OrbitShapes.bubble).background(c.surface2).padding(12.dp), contentAlignment = Alignment.Center) {
                    Column {
                        OrbitText("OrbitBottomDock (GlassDock)", style = Orbit.type.metaMedium, color = c.text3)
                        Spacer(Modifier.height(6.dp))
                        Box(Modifier.fillMaxWidth()) {
                            GlassDock(
                                selected = demoTabFor(segmented),
                                unreadTotal = 6,
                                onSelect = { tab -> segmented = demoTabIndex(tab) },
                                onCreate = { showAttach = true },
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                    }
                }
                Spacer(Modifier.height(8.dp))
                Box(Modifier.fillMaxWidth().clip(OrbitShapes.bubble).background(c.surface2)) {
                    NavRail(
                        selected = OrbitTab.HOME, unreadTotal = 6,
                        onSelect = { store.showSnackbar("Rail: ${it.label}") },
                        onCreate = { showAttach = true },
                        onSettings = { store.showSnackbar("Rail settings") },
                        modifier = Modifier.height(280.dp),
                    )
                }
                Spacer(Modifier.height(8.dp))
                OrbitButton("Open full call screen mock", onClick = { demoCallActive = true }, kind = ButtonKind.SECONDARY, glyph = Glyph.Phone)
            }

            CatalogSection("Open-source building blocks", "Documented in mobile-kotlin/OPEN-SOURCE.md") {
                OrbitText(
                    "Material3 (Apache-2.0, Compose BOM 2025.05.01) supplies Text, BasicTextField, CircularProgressIndicator, Dialog, PullToRefreshBox and ripple. Compose Foundation adds Pager, LazyColumn, transformable, clickable and combinedClickable. Onest and Sora fonts are OFL. Everything else is an Orbit component or vendored pattern, token-overridden.",
                    style = Orbit.type.bodySm, color = c.text2,
                )
                Spacer(Modifier.height(8.dp))
                OrbitText(
                    "Motion preview: d1 90ms press, d2 160ms morph, d3 spring(0.9, 700), d4/d5 spring(0.82, 420). Toggle reduce motion in Settings or the dev panel to see fades.",
                    style = Orbit.type.caption, color = c.text3,
                )
            }
            Spacer(Modifier.height(40.dp))
        }
    }

    if (showAttach) {
        OrbitSheet(onDismiss = { showAttach = false }) {
            OrbitAttachmentSheet(onPick = { kind ->
                showAttach = false
                if (kind == "sticker") showStickers = true
                else if (kind == "camera") showRecorder = true
                else if (kind == "voice") showVoiceRec = true
                else store.showSnackbar("Picked: $kind")
            })
        }
    }
    if (showStickers) {
        OrbitSheet(onDismiss = { showStickers = false }) {
            Column(Modifier.padding(horizontal = 20.dp)) {
                OrbitText("Stickers and emoji", style = Orbit.type.title, color = c.text)
                Spacer(Modifier.height(8.dp))
                OrbitStickerPicker(
                    onEmoji = { emoji -> composerText += emoji; showStickers = false },
                    onSticker = { s -> store.showSnackbar("Sticker picked $s"); showStickers = false },
                    onGif = { g -> store.showSnackbar("GIF picked $g"); showStickers = false },
                )
            }
        }
    }
    if (showVoiceRec) {
        OrbitSheet(onDismiss = { showVoiceRec = false }) {
            Column(Modifier.padding(horizontal = 20.dp)) {
                OrbitText("Hold to record", style = Orbit.type.title, color = c.text)
                Spacer(Modifier.height(8.dp))
                OrbitVoiceRecorder(
                    onSend = { ms -> showVoiceRec = false; store.showSnackbar("Voice note recorded, ${ms / 1000}s.") },
                    onCancel = { store.showSnackbar("Recording cancelled.") },
                )
            }
        }
    }
    if (showRecorder) {
        OrbitSheet(onDismiss = { showRecorder = false }) {
            OrbitRecorderSheet(
                onCaptured = { photo, sec -> showRecorder = false; store.showSnackbar("Captured $photo, ${sec}s.") },
                onClose = { showRecorder = false },
                modifier = Modifier.padding(horizontal = 20.dp),
            )
        }
    }
    if (demoCallActive) {
        Box(
            Modifier.fillMaxSize().background(c.scrim).padding(24.dp),
            contentAlignment = Alignment.Center,
        ) {
            Column(
                Modifier.fillMaxWidth().clip(OrbitShapes.dialog).background(c.surface).padding(20.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                OrbitAvatar(mira.initials, mira.colorKey, 72.dp)
                Spacer(Modifier.height(10.dp))
                OrbitText("Call screen mock", style = Orbit.type.title, color = c.text)
                OrbitText("The live call UI lives in CallScreen; capability-gated per chat.", style = Orbit.type.bodySm, color = c.text2)
                Spacer(Modifier.height(12.dp))
                OrbitButton("Close", onClick = { demoCallActive = false }, kind = ButtonKind.SECONDARY)
            }
        }
    }
}

@Composable
private fun CatalogSection(
    title: String,
    subtitle: String,
    content: @Composable ColumnScope.() -> Unit,
) {
    val c = Orbit.colors
    Spacer(Modifier.height(22.dp))
    OrbitText(title, style = Orbit.type.title, color = c.text, modifier = Modifier.semantics { heading() })
    OrbitText(subtitle, style = Orbit.type.caption, color = c.text3)
    Spacer(Modifier.height(10.dp))
    Column(
        Modifier
            .fillMaxWidth()
            .clip(OrbitShapes.bubble)
            .background(c.surface)
            .padding(14.dp),
        content = content,
    )
}

private fun demoTabFor(index: Int): OrbitTab = when (index % 4) {
    0 -> OrbitTab.HOME
    1 -> OrbitTab.CHATS
    2 -> OrbitTab.REELS
    else -> OrbitTab.YOU
}

private fun demoTabIndex(tab: OrbitTab): Int = when (tab) {
    OrbitTab.HOME -> 0
    OrbitTab.CHATS -> 1
    OrbitTab.REELS -> 2
    OrbitTab.YOU -> 3
}
