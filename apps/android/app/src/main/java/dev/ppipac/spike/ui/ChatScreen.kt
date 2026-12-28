package dev.ppipac.spike.ui

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Done
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import dev.ppipac.spike.data.GROUP_GUTTER
import dev.ppipac.spike.data.KEEP_VIEW_ONCE_DEFAULT
import dev.ppipac.spike.data.MEDIA_BUBBLE_PADDING
import dev.ppipac.spike.data.MediaPreview
import dev.ppipac.spike.data.MediaPreviewInput
import dev.ppipac.spike.data.MediaUnavailableText
import dev.ppipac.spike.data.Message
import dev.ppipac.spike.data.MessageCache
import dev.ppipac.spike.data.Poll
import dev.ppipac.spike.data.PIN_DURATION_OPTIONS
import dev.ppipac.spike.data.PinAuthorContext
import dev.ppipac.spike.data.PinnedMessageSummary
import dev.ppipac.spike.data.activePins
import dev.ppipac.spike.data.canPinMessage
import dev.ppipac.spike.data.clampPinIndex
import dev.ppipac.spike.data.defaultChatCapabilities
import dev.ppipac.spike.data.isMessagePinned
import dev.ppipac.spike.data.parseInstant
import dev.ppipac.spike.data.pinAuthorName
import dev.ppipac.spike.data.pinSnippet
import dev.ppipac.spike.data.stepPinIndex
import dev.ppipac.spike.data.PollCreate
import dev.ppipac.spike.data.PollVoteAffordance
import dev.ppipac.spike.data.PollVoterGroup
import dev.ppipac.spike.data.Realtime
import dev.ppipac.spike.data.UploadPhase
import dev.ppipac.spike.data.albumCellSize
import dev.ppipac.spike.data.ballotToSend
import dev.ppipac.spike.data.canClosePoll
import dev.ppipac.spike.data.canVoteInPoll
import dev.ppipac.spike.data.canViewPollVotes
import dev.ppipac.spike.data.colorForKey
import dev.ppipac.spike.data.dayKey
import dev.ppipac.spike.data.dayLabel
import dev.ppipac.spike.data.emojiOnlyBackground
import dev.ppipac.spike.data.findAlbums
import dev.ppipac.spike.data.formatBytes
import dev.ppipac.spike.data.formatDuration
import dev.ppipac.spike.data.formatFullTimestamp
import dev.ppipac.spike.data.initials
import dev.ppipac.spike.data.isOfflineNotice
import dev.ppipac.spike.data.ringFraction
import dev.ppipac.spike.data.mediaBoxSize
import dev.ppipac.spike.data.mediaBoxWidth
import dev.ppipac.spike.data.mediaKindLabel
import dev.ppipac.spike.data.mediaPreview
import dev.ppipac.spike.data.previewThumbnailAvailable
import dev.ppipac.spike.data.videoLoadingLabel
import dev.ppipac.spike.data.mediaUnavailableText
import dev.ppipac.spike.data.messageTime
import dev.ppipac.spike.data.openOnceDialog
import dev.ppipac.spike.data.parseInstant
import dev.ppipac.spike.data.nextPollBallot
import dev.ppipac.spike.data.pollCountLabel
import dev.ppipac.spike.data.pollFooter
import dev.ppipac.spike.data.pollHint
import dev.ppipac.spike.data.pollPercent
import dev.ppipac.spike.data.pollPrompt
import dev.ppipac.spike.data.pollTally
import dev.ppipac.spike.data.pollVoteAffordance
import dev.ppipac.spike.data.pollVoteFailure
import dev.ppipac.spike.data.pollVoterGroups
import dev.ppipac.spike.data.pollVoterLabel
import dev.ppipac.spike.data.pollVoterSummary
import dev.ppipac.spike.data.PollVoterSummary
import dev.ppipac.spike.data.readerLabel
import dev.ppipac.spike.data.ReaderLookup
import dev.ppipac.spike.data.SeenByOptions
import dev.ppipac.spike.data.groupSelfIds
import dev.ppipac.spike.data.normalizeReaders
import dev.ppipac.spike.data.readerLookup
import dev.ppipac.spike.data.sameBallot
import dev.ppipac.spike.data.sameConversationGroup
import dev.ppipac.spike.data.latestSeenByMessageId
import dev.ppipac.spike.data.seenByForMessage
import dev.ppipac.spike.data.selectedPollOptions
import dev.ppipac.spike.data.ChatTitleLike
import dev.ppipac.spike.data.SenderContext
import dev.ppipac.spike.data.LinkPartKind
import dev.ppipac.spike.data.SenderScheme
import dev.ppipac.spike.data.chatMentionIndex
import dev.ppipac.spike.data.linkify
import dev.ppipac.spike.data.buildContactDirectory
import dev.ppipac.spike.data.isUnavailableViewOnceStub
import dev.ppipac.spike.data.resolveChatTitle
import dev.ppipac.spike.data.senderColor
import dev.ppipac.spike.data.senderKey
import dev.ppipac.spike.data.senderLabel
import dev.ppipac.spike.data.videoLoadingLabel
import dev.ppipac.spike.data.votersForOption
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private enum class Tick { Single, Double }

/** Where the time/tick row sits relative to the text, as `message-row.tsx`. */
private enum class MetaPlacement { Stacked, Row, Float }

/**
 * One measure cache for the whole app, as `message-row.tsx` keeps its
 * module-level `const measureCache = createMeasureCache()`: a bubble that
 * scrolled out of the list restores its numbers when it comes back.
 */
private val measureCache = MeasureCache()

/** Screen 3: one conversation, newest at the bottom, composer glued to the IME. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatScreen(
    route: Route.Chat,
    state: UiState,
    onBack: () -> Unit,
    onDraft: (String) -> Unit,
    onViewOnce: (Boolean) -> Unit,
    onSend: () -> Unit,
    onAttachPhotos: (List<Uri>) -> Unit,
    onAttachFiles: (List<Uri>) -> Unit,
    onRemoveStaged: (String) -> Unit,
    onOpenMedia: (Message) -> Unit,
    onVotePoll: suspend (Message, List<String>) -> Unit,
    onClosePoll: suspend (Message) -> Unit,
    onCreatePoll: suspend (PollCreate) -> Unit,
    onLoadOlder: () -> Unit,
    onChatResumed: () -> Unit,
    onCheckStaleHead: () -> Unit,
    onRetry: (String) -> Unit,
    onPinMessage: (Message, Int) -> Unit,
    onUnpinPinned: (PinnedMessageSummary) -> Unit,
    onUnpinMessage: (Message) -> Unit,
    onJumpToPinned: (String) -> Unit,
    onRetryConnection: () -> Unit,
    onToggleHud: () -> Unit,
    showHud: Boolean,
    modifier: Modifier = Modifier,
) {
    val insets by rememberInsets()
    // This one expression is the whole keyboard story: the composer's bottom
    // padding is the larger of the IME and the navigation bar, measured by the
    // platform. No didShow/didHide events, no keyboard-height arithmetic.
    val bottomInset = WindowInsets.ime.union(WindowInsets.navigationBars)

    /**
     * The list lives up here, not inside [MessageList], because the send button
     * is the only thing that arms the pin and it has to read whether the reader
     * was at the tail at the moment of the tap.
     */
    val listState = rememberLazyListState()
    val followTailSlack = with(LocalDensity.current) { FOLLOW_TAIL_SLACK_DP.dp.roundToPx() }
    val scope = rememberCoroutineScope()
    /** The message whose reader list is open, or null when the sheet is closed. */
    var seenByMessage by remember { mutableStateOf<Message?>(null) }
    /** The poll composer sheet; its field state lives inside the sheet. */
    var pollOpen by remember { mutableStateOf(false) }
    val selfIds = remember(state.whatsappPhone) { groupSelfIds(state.whatsappPhone) }
    val chatRow = state.chats.firstOrNull { it.id == route.id }
    val contactDirectory = remember(state.participants, state.contacts) {
        buildContactDirectory(state.contacts, state.participants)
    }
    val chatTitle = remember(chatRow, route.title, contactDirectory) {
        val resolved = if (chatRow != null) {
            resolveChatTitle(chatRow, contactDirectory)
        } else {
            resolveChatTitle(
                ChatTitleLike(
                    id = route.id,
                    title = route.title,
                    kind = route.kind,
                    source = route.source,
                ),
                contactDirectory,
            )
        }
        resolved ?: "Conversation"
    }
    val lookup = remember(contactDirectory) {
        ReaderLookup(contactDirectory.names, contactDirectory.phones)
    }
    val senderContext = remember(chatTitle, route.kind, contactDirectory) {
        SenderContext(
            chatTitle = chatTitle,
            direct = route.kind == "direct",
            names = contactDirectory.names,
            phones = contactDirectory.phones,
        )
    }
    val mentionNames = remember(state.contacts, state.participants, state.messages, contactDirectory) {
        chatMentionIndex(state.contacts, state.participants, state.messages, contactDirectory)
    }
    var pinTarget by remember { mutableStateOf<Message?>(null) }
    var actionMessage by remember { mutableStateOf<Message?>(null) }
    var pinIndex by remember { mutableIntStateOf(0) }
    var pinClock by remember { mutableLongStateOf(System.currentTimeMillis()) }
    val activePinned = remember(chatRow?.pinnedMessages, pinClock) {
        activePins(chatRow?.pinnedMessages, pinClock)
    }
    val safePinIndex = clampPinIndex(pinIndex, activePinned.size)
    val currentPin = activePinned.getOrNull(safePinIndex)
    val pinAuthorContext = remember(chatTitle, route.kind, state.userId, lookup) {
        PinAuthorContext(
            chatTitle = chatTitle,
            direct = route.kind == "direct",
            selfId = state.userId,
            names = lookup.names,
            phones = lookup.phones,
        )
    }
    LaunchedEffect(chatRow?.pinnedMessages, pinClock) {
        val upcoming = (chatRow?.pinnedMessages ?: emptyList())
            .mapNotNull { pin ->
                pin.pinnedUntil?.takeIf { it.isNotEmpty() }?.let { parseInstant(it)?.toEpochMilli() }
            }
            .filter { it > System.currentTimeMillis() }
        if (upcoming.isNotEmpty()) {
            val next = upcoming.min()
            val waitMs = minOf(maxOf(0L, next - System.currentTimeMillis()) + 100L, 2_147_483_647L)
            delay(waitMs)
            pinClock = System.currentTimeMillis()
        }
    }

    /*
     * Return to the foreground: refresh the newest page and the read receipt,
     * as the AppState `active` listener does in `chat/[id].tsx` after a
     * background/inactive pass. A fresh mount is not a resume; the open action
     * already loads the newest page and marks read.
     */
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner, route.id) {
        var backgrounded = false
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_PAUSE, Lifecycle.Event.ON_STOP -> backgrounded = true
                Lifecycle.Event.ON_RESUME -> if (backgrounded) {
                    backgrounded = false
                    onChatResumed()
                }
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    /*
     * The cached log is never refetched wholesale. When the inbox row knows a
     * newer message than the log (cold start, a bridge that was offline), pull
     * just the newest page once for that row version.
     */
    val headRow = state.chats.firstOrNull { it.id == route.id }
    LaunchedEffect(
        route.id,
        headRow?.lastMessageTimestamp,
        headRow?.lastMessageAt,
        state.messages.lastOrNull()?.timestamp,
        state.loadingMessages,
    ) {
        if (!state.loadingMessages) onCheckStaleHead()
    }

    /**
     * Deadline (epoch ms) of the tail pin, 0 when idle, as `nextTailPin()` in
     * `lib/chat-scroll.ts`. A send from the bottom arms it, and every content
     * change or 50 ms tick re-asserts the newest row until it expires, so two
     * overlapping sends cannot lose the newest bubble. Only a finger past the
     * slack clears it early: the list's own offset correction right after an
     * insert is programmatic, and reading that scroll as "the reader moved up"
     * is how a one-shot pin disarms itself in the exact frame it was armed for.
     */
    var pinUntil by remember { mutableLongStateOf(0L) }
    var pinRunning by remember { mutableStateOf(false) }
    /** The content effect must not fire on first composition, only on growth. */
    var contentSeen by remember { mutableStateOf(false) }

    /**
     * Which genuinely new message ids should play the bubble entrance, as
     * `chat/[id].tsx` plans it from `lib/message-entrance.ts`: the plan lives
     * at list level so recycling and scroll mounts never replay it, and the
     * ids clear once the short entrance has finished.
     */
    var entranceChatId by remember { mutableStateOf(route.id) }
    var entranceState by remember { mutableStateOf(createEntranceState()) }
    var entranceSource by remember { mutableStateOf<List<Message>?>(null) }
    var entranceIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    var entranceRevision by remember { mutableIntStateOf(0) }
    if (entranceChatId != route.id) {
        val plan = planMessageEntrance(
            createEntranceState(),
            state.messages.map { it.toEntranceMessage() },
            System.currentTimeMillis(),
        )
        entranceChatId = route.id
        entranceState = plan.state
        entranceSource = state.messages
        entranceIds = emptySet()
        entranceRevision += 1
    } else if (entranceSource !== state.messages) {
        val plan = planMessageEntrance(
            entranceState,
            state.messages.map { it.toEntranceMessage() },
            System.currentTimeMillis(),
        )
        entranceState = plan.state
        entranceSource = state.messages
        entranceIds = plan.animate
        entranceRevision += 1
    }
    LaunchedEffect(entranceIds, entranceRevision) {
        if (entranceIds.isEmpty()) return@LaunchedEffect
        delay(MESSAGE_ENTRANCE_CLEAR_MS)
        entranceIds = emptySet()
    }

    fun holdTailPin(event: TailPinEvent) {
        val until = nextTailPin(pinUntil, event)
        pinUntil = until
        pinRunning = until != 0L
    }

    /**
     * The "Latest" pill and the newest-incoming arrival rule from
     * `chat/[id].tsx`: the pill shows once the reader is more than 96 dp up
     * the history, and a new incoming message either follows the tail or
     * announces itself with the pill, never silently below the fold.
     */
    val latestThresholdPx = with(LocalDensity.current) { LATEST_PILL_THRESHOLD_DP.dp.roundToPx() }
    val latestRisePx = with(LocalDensity.current) { 25.dp.roundToPx() }
    val newestIncoming = remember(state.messages) {
        state.messages.lastOrNull { it.direction == "incoming" }
    }
    var arrivalChatId by remember { mutableStateOf(route.id) }
    var lastIncoming by remember { mutableStateOf<IncomingMark?>(null) }
    var showLatest by remember { mutableStateOf(false) }
    if (arrivalChatId != route.id) {
        arrivalChatId = route.id
        lastIncoming = null
        showLatest = false
    }

    LaunchedEffect(listState, latestThresholdPx) {
        snapshotFlow { listState.offsetFromBottom() }.collect { offset ->
            val next = shouldShowLatestPill(offset, latestThresholdPx)
            if (next != showLatest) showLatest = next
        }
    }

    LaunchedEffect(route.id, newestIncoming?.id) {
        val plan = planIncomingArrival(
            previous = lastIncoming,
            current = newestIncoming?.let { message ->
                IncomingMark(
                    id = message.id,
                    timestampMs = parseInstant(message.timestamp)?.toEpochMilli(),
                )
            },
            atTail = listState.isFollowingTail(followTailSlack),
            latestShown = showLatest,
        )
        lastIncoming = plan.mark
        when (plan.action) {
            ArrivalAction.FollowTail -> {
                holdTailPin(
                    TailPinEvent.Content(
                        now = System.currentTimeMillis(),
                        offsetFromBottom = listState.offsetFromBottom(),
                        threshold = followTailSlack,
                    ),
                )
                scope.launch { listState.animateScrollToItem(0) }
            }
            ArrivalAction.ShowLatest -> showLatest = true
            ArrivalAction.Ignore -> Unit
        }
    }

    LaunchedEffect(pinRunning) {
        while (pinRunning) {
            if (!tailPinActive(System.currentTimeMillis(), pinUntil)) {
                pinUntil = 0L
                pinRunning = false
                break
            }
            listState.scrollToItem(0)
            delay(50)
            pinUntil = nextTailPin(pinUntil, TailPinEvent.Tick(System.currentTimeMillis()))
        }
    }

    LaunchedEffect(listState) {
        listState.interactionSource.interactions.collect { interaction ->
            if (interaction is DragInteraction.Start) {
                holdTailPin(
                    TailPinEvent.Drag(
                        now = System.currentTimeMillis(),
                        offsetFromBottom = listState.offsetFromBottom(),
                        threshold = followTailSlack,
                    ),
                )
            }
        }
    }

    LaunchedEffect(state.messages.lastOrNull()?.id) {
        if (!contentSeen) {
            contentSeen = true
            return@LaunchedEffect
        }
        // Content grew. An armed pin survives the list's own correction, and a
        // reader already at the tail arms a fresh window: an arriving message
        // follows, a reader up the history is never yanked down.
        holdTailPin(
            TailPinEvent.Content(
                now = System.currentTimeMillis(),
                offsetFromBottom = listState.offsetFromBottom(),
                threshold = followTailSlack,
            ),
        )
        if (tailPinActive(System.currentTimeMillis(), pinUntil)) listState.scrollToItem(0)
    }

    Scaffold(
        modifier = modifier.fillMaxSize(),
        containerColor = Ppipac.ground,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        topBar = {
            TopAppBar(
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = Ppipac.text)
                    }
                },
                title = {
                    Column(
                        modifier = Modifier.clickable(
                            interactionSource = null,
                            indication = null,
                            onClick = { onToggleHud() },
                        ),
                    ) {
                        Text(
                            text = chatTitle,
                            style = MaterialTheme.typography.headlineSmall.copy(fontSize = 20.sp),
                            color = Ppipac.text,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            text = chatSubtitle(
                                direct = route.kind == "direct",
                                participantCount = state.participants.size,
                                typing = state.typing,
                                online = state.presence[route.id] == true,
                                // RN falls back to the source label; the port
                                // has no source labels yet (row 43).
                                fallback = if (state.connection == Realtime.State.Open) {
                                    "live"
                                } else {
                                    "offline · retrying"
                                },
                            ),
                            style = MaterialTheme.typography.labelSmall.copy(letterSpacing = 0.sp),
                            color = Ppipac.muted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = Ppipac.ground,
                    titleContentColor = Ppipac.text,
                ),
            )
        },
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding)) {
            Column(Modifier.fillMaxSize()) {
                if (state.offline || state.outbox.pending + state.outbox.paused > 0) {
                    OfflineBanner(
                        snapshot = state.connectivity,
                        checking = state.checkingConnection,
                        outbox = state.outbox,
                        onRetry = onRetryConnection,
                        modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
                    )
                }
                currentPin?.let { pin ->
                    PinnedBanner(
                        pin = pin,
                        author = pinAuthorName(pin, pinAuthorContext),
                        index = safePinIndex,
                        count = activePinned.size,
                        onJump = { onJumpToPinned(pin.id) },
                        onPrev = { pinIndex = stepPinIndex(safePinIndex, activePinned.size, -1) },
                        onNext = { pinIndex = stepPinIndex(safePinIndex, activePinned.size, 1) },
                        onUnpin = { onUnpinPinned(pin) },
                    )
                }
                Box(Modifier.weight(1f)) {
                    when {
                        state.loadingMessages && state.messages.isEmpty() ->
                            LoadingBlock("Loading messages…")
                        state.messages.isEmpty() ->
                            Text(
                                text = state.failure ?: "No messages yet",
                                style = MaterialTheme.typography.bodyMedium,
                                color = if (state.failure != null) Ppipac.danger else Ppipac.muted,
                                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                                modifier = Modifier
                                    .align(Alignment.Center)
                                    .padding(horizontal = 32.dp),
                            )
                        else -> MessageList(
                            listState = listState,
                            messages = state.messages,
                            hasOlder = state.hasOlder,
                            loadingOlder = state.loadingOlder,
                            senderContext = senderContext,
                            mentionNames = mentionNames,
                            source = route.source,
                            direct = route.kind == "direct",
                            userId = state.userId,
                            selfIds = selfIds,
                            lookup = lookup,
                            pollBusyId = state.pollBusyId,
                            downloadingMedia = state.downloadingMedia,
                            downloadProgress = state.downloadProgress,
                            onLoadOlder = onLoadOlder,
                            onRetry = onRetry,
                            onOpenMedia = onOpenMedia,
                            onVotePoll = onVotePoll,
                            onClosePoll = onClosePoll,
                            onOpenSeenBy = { seenByMessage = it },
                            entranceIds = entranceIds,
                            highlightMessageId = state.highlightMessageId,
                            onActions = { message ->
                                if (isMessagePinned(message) ||
                                    canPinMessage(defaultChatCapabilities(route.source).pin, message)
                                ) {
                                    actionMessage = message
                                }
                            },
                            modifier = Modifier.fillMaxSize(),
                        )
                    }
                    LatestPillOverlay(
                        visible = showLatest,
                        risePx = latestRisePx,
                        onClick = {
                            showLatest = false
                            scope.launch { listState.animateScrollToItem(0) }
                        },
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .padding(bottom = 10.dp),
                    )
                }
                state.failure?.let { failure ->
                    NoticeLine(
                        text = failure,
                        offline = isOfflineNotice(failure),
                        modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
                    )
                }
                (state.attachError ?: state.mediaNotice)?.let { notice ->
                    NoticeLine(
                        text = notice,
                        offline = isOfflineNotice(notice),
                        modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
                    )
                }
                Composer(
                    state = state,
                    onDraft = onDraft,
                    onViewOnce = onViewOnce,
                    viewOnceAllowed = route.source == "whatsapp",
                    onSend = {
                        // The pin belongs to the sender: from the tail the newest
                        // bubble is already in place and the deadline holds it
                        // there; from up the history the new one is out of view
                        // and the list has to follow it, animated.
                        if (listState.isFollowingTail(followTailSlack)) {
                            holdTailPin(
                                TailPinEvent.Content(
                                    now = System.currentTimeMillis(),
                                    offsetFromBottom = listState.offsetFromBottom(),
                                    threshold = followTailSlack,
                                ),
                            )
                            scope.launch { listState.scrollToItem(0) }
                        } else {
                            pinUntil = 0L
                            pinRunning = false
                            scope.launch { listState.animateScrollToItem(0) }
                        }
                        onSend()
                    },
                    onAttachPhotos = onAttachPhotos,
                    onAttachFiles = onAttachFiles,
                    onCreatePoll = { pollOpen = true },
                    onRemoveStaged = onRemoveStaged,
                    bottomInset = bottomInset,
                )
            }
            if (showHud) {
                InsetsHud(
                    snapshot = insets,
                    composerBottom = maxOf(insets.ime, insets.navigationBar),
                    modifier = Modifier.align(Alignment.TopEnd),
                )
            }
        }
    }

    val openSeenBy = seenByMessage
    if (openSeenBy != null) {
        SeenBySheet(
            message = openSeenBy,
            selfIds = selfIds,
            lookup = lookup,
            onClose = { seenByMessage = null },
        )
    }
    if (pollOpen) {
        PollComposerSheet(
            source = route.source,
            // `Chat.native_polls` is the server's decision (with its
            // single-account fallback); until the chat row parses it the
            // WhatsApp-like source stands in (row 43).
            nativePolls = route.source == "whatsapp",
            onClose = { pollOpen = false },
            onSubmit = onCreatePoll,
        )
    }
    actionMessage?.let { active ->
        val pinned = isMessagePinned(active)
        val pinAllowed = canPinMessage(defaultChatCapabilities(route.source).pin, active)
        MessagePinActionSheet(
            pinned = pinned,
            pinAllowed = pinAllowed,
            onClose = { actionMessage = null },
            onTogglePin = {
                actionMessage = null
                if (pinned) {
                    onUnpinMessage(active)
                } else {
                    pinTarget = active
                }
            },
        )
    }
    pinTarget?.let { target ->
        PinDurationSheet(
            subtitle = dev.ppipac.spike.data.previewOf(target).orEmpty().ifEmpty { null },
            onClose = { pinTarget = null },
            onPick = { seconds ->
                onPinMessage(target, seconds)
                pinTarget = null
            },
        )
    }
}

/** Fade-and-slide wrapper for the pill (`FadeInDown` 160 ms, `FadeOutDown` 120 ms). */
@Composable
private fun LatestPillOverlay(
    visible: Boolean,
    risePx: Int,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    androidx.compose.animation.AnimatedVisibility(
        visible = visible,
        enter = fadeIn(tween(160)) + slideInVertically(tween(160)) { -risePx },
        exit = fadeOut(tween(120)) + slideOutVertically(tween(120)) { risePx },
        modifier = modifier,
    ) {
        LatestPill(onClick)
    }
}

/** The "Latest" pill over the bottom of the list, `styles.jumpPill` in `chat/[id].tsx`. */
@Composable
private fun LatestPill(onClick: () -> Unit) {
    val interactionSource = remember { MutableInteractionSource() }
    val pressed by interactionSource.collectIsPressedAsState()
    Box(
        modifier = Modifier
            .graphicsLayer { alpha = if (pressed) 0.86f else 1f }
            .shadow(6.dp, CircleShape)
            .background(Ppipac.accent, CircleShape)
            .clickable(
                interactionSource = interactionSource,
                indication = null,
                role = Role.Button,
                onClick = onClick,
            )
            .semantics { contentDescription = "Jump to the newest message" }
            .padding(start = 10.dp, end = 12.dp, top = 7.dp, bottom = 7.dp),
        contentAlignment = Alignment.Center,
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            LatestChevron()
            Text(
                text = "Latest",
                style = MaterialTheme.typography.bodySmall.copy(
                    fontSize = 11.sp,
                    lineHeight = 15.4.sp,
                    letterSpacing = 0.sp,
                    fontWeight = FontWeight.Normal,
                ),
                color = Ppipac.accentInk,
            )
        }
    }
}

/** `chevronDown` from `components/ui/icons.tsx`, 16 dp in `colors.accentInk`. */
@Composable
private fun LatestChevron() {
    Canvas(Modifier.size(16.dp)) {
        val scale = size.width / 24f
        val path = Path().apply {
            moveTo(5f * scale, 9f * scale)
            lineTo(12f * scale, 16f * scale)
            lineTo(19f * scale, 9f * scale)
        }
        drawPath(
            path,
            Ppipac.accentInk,
            style = Stroke(width = 1.6f * scale, cap = StrokeCap.Round, join = StrokeJoin.Round),
        )
    }
}

/* ------------------------------------------------------------- message list */

private sealed interface Row {
    data class Day(val key: String, val label: String) : Row
    data class Msg(
        val message: Message,
        val lastOfGroup: Boolean,
        /** The sender label above this bubble, when the thread names one. */
        val sender: String?,
    ) : Row

    /**
     * Consecutive photos/clips from one sender in one group window, oldest
     * first (`AlbumRow` in `message-row.tsx`). The newest photo owns the time
     * and ticks, the oldest the sender label.
     */
    data class Album(
        val key: String,
        val messages: List<Message>,
        val lastOfGroup: Boolean,
        val sender: String?,
    ) : Row

    /** A centred system notice or WhatsApp wait, keyed by its message id. */
    data class System(val key: String, val text: String) : Row

    data object Older : Row
}

/**
 * `sameGroup()` from `lib/conversation.ts`: two messages share a bubble block
 * only when they are the same author on the same day and close in time. The
 * author is the resolved label, not the stored id — rows written by the older
 * bridge share the group JID, and the id alone would merge every member.
 */
private fun sameGroup(older: Message, newer: Message, context: SenderContext): Boolean =
    sameConversationGroup(older, newer) { message -> senderKey(message, context) }

/**
 * Chronological input, newest-first rows for a `reverseLayout` list: index 0
 * sits at the bottom, so a new message is pinned to the composer for free and
 * `imePadding` never has to move it.
 */
private fun buildRows(
    messages: List<Message>,
    hasOlder: Boolean,
    context: SenderContext,
): List<Row> {
    val rows = ArrayList<Row>(messages.size + 4)
    val direct = context.direct
    val key: (Message) -> String = { message -> senderKey(message, context) }
    val albums = findAlbums(messages, key).associateBy { it.first }
    var lastDay: String? = null
    var index = 0
    while (index < messages.size) {
        val message = messages[index]
        val day = dayKey(message.timestamp)
        if (day != lastDay) {
            rows += Row.Day(day, dayLabel(message.timestamp))
            lastDay = day
        }
        // `message-row.tsx` returns early for system rows (dropping bridge
        // noise) and for WhatsApp's "Waiting for this message" stand-in: both
        // are a centred notice, never a bubble.
        val unavailableMedia = if (message.media == null &&
            !message.deleted &&
            message.status != "pending"
        ) {
            mediaUnavailableText(message.kind, message.mediaUnavailable, message.viewOnce)
        } else {
            null
        }
        when (
            val notice = systemRowDecision(
                message.kind,
                message.text,
                message.media != null,
                messageTime(message.timestamp),
                unavailableViewOnceStub = isUnavailableViewOnceStub(message),
                unavailableMedia = unavailableMedia != null,
            )
        ) {
            is SystemRowDecision.Notice -> {
                rows += Row.System(message.id, notice.text)
                index += 1
                continue
            }
            SystemRowDecision.Skip -> {
                index += 1
                continue
            }
            SystemRowDecision.NotSystem -> Unit
        }
        val album = albums[index]
        if (album != null) {
            val run = messages.subList(album.first, album.last + 1)
            val oldest = run.first()
            val newest = run.last()
            val older = messages.getOrNull(album.first - 1)
            val newer = messages.getOrNull(album.last + 1)
            val lastOfGroup = newer == null || !sameGroup(newest, newer, context)
            val firstOfGroup = older == null || !sameGroup(older, oldest, context)
            val sender = if (!direct && oldest.direction == "incoming" && firstOfGroup) {
                senderLabel(oldest, context)
            } else {
                null
            }
            rows += Row.Album("album-${oldest.id}", run.toList(), lastOfGroup, sender)
            index = album.last + 1
            continue
        }
        // `showMeta` marks the oldest row of a block (sender name), `lastOfGroup`
        // its newest (time, ticks, tail).
        val older = messages.getOrNull(index - 1)
        val newer = messages.getOrNull(index + 1)
        val lastOfGroup = newer == null || !sameGroup(message, newer, context)
        val firstOfGroup = older == null || !sameGroup(older, message, context)
        val sender = if (!direct && message.direction == "incoming" && firstOfGroup) {
            senderLabel(message, context)
        } else {
            null
        }
        rows += Row.Msg(message, lastOfGroup, sender)
        index += 1
    }
    rows.reverse()
    if (hasOlder) rows += Row.Older
    return rows
}

@Composable
private fun MessageList(
    listState: LazyListState,
    messages: List<Message>,
    hasOlder: Boolean,
    loadingOlder: Boolean,
    senderContext: SenderContext,
    mentionNames: Map<String, String>,
    source: String,
    direct: Boolean,
    userId: String?,
    selfIds: List<String>,
    lookup: ReaderLookup,
    pollBusyId: String?,
    downloadingMedia: String?,
    downloadProgress: Float,
    onLoadOlder: () -> Unit,
    onRetry: (String) -> Unit,
    onOpenMedia: (Message) -> Unit,
    onVotePoll: suspend (Message, List<String>) -> Unit,
    onClosePoll: suspend (Message) -> Unit,
    onOpenSeenBy: (Message) -> Unit,
    entranceIds: Set<String>,
    highlightMessageId: String?,
    onActions: (Message) -> Unit,
    modifier: Modifier = Modifier,
) {
    val rows = remember(messages, hasOlder, senderContext) {
        buildRows(messages, hasOlder, senderContext)
    }
    // Beeper semantics: computed once per thread from the full loaded log, not
    // from the rendered window, so the line never jumps while scrolling.
    val latestSeenBy = remember(messages, direct, selfIds) {
        latestSeenByMessageId(messages, direct = direct, selfIds = selfIds)
    }
    LaunchedEffect(highlightMessageId, rows) {
        if (highlightMessageId == null) return@LaunchedEffect
        val index = rows.indexOfFirst { row ->
            when (row) {
                is Row.Msg -> row.message.id == highlightMessageId
                is Row.Album -> row.messages.any { it.id == highlightMessageId }
                else -> false
            }
        }
        if (index >= 0) {
            delay(80)
            listState.scrollToItem(index)
        }
    }

    LazyColumn(
        state = listState,
        reverseLayout = true,
        modifier = modifier,
        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
        // Reverse layout pins the newest row to the composer, but a short
        // conversation would otherwise sit at the top of the viewport.
        verticalArrangement = Arrangement.spacedBy(2.dp, Alignment.Bottom),
    ) {
        items(rows, key = { row ->
            when (row) {
                is Row.Day -> "day-${row.key}"
                is Row.Msg -> row.message.id
                is Row.Album -> row.key
                is Row.System -> row.key
                Row.Older -> "older"
            }
        }) { row ->
            when (row) {
                is Row.Day -> DaySeparator(row.label)
                is Row.Album -> AlbumRow(
                    row = row,
                    downloadingMedia = downloadingMedia,
                    downloadProgress = downloadProgress,
                    direct = direct,
                    onOpenMedia = onOpenMedia,
                )
                is Row.Msg -> MessageEntrance(animate = row.message.id in entranceIds) {
                    Bubble(
                        message = row.message,
                        lastOfGroup = row.lastOfGroup,
                        sender = row.sender,
                        userId = userId,
                        selfIds = selfIds,
                        lookup = lookup,
                        source = source,
                        pollBusyId = pollBusyId,
                        downloadingMedia = downloadingMedia,
                        downloadProgress = downloadProgress,
                        direct = direct,
                        showSeenBy = row.message.id == latestSeenBy,
                        onRetry = { onRetry(row.message.id) },
                        onOpenMedia = onOpenMedia,
                        onVotePoll = onVotePoll,
                        onClosePoll = onClosePoll,
                        onOpenSeenBy = onOpenSeenBy,
                        mentionNames = mentionNames,
                        highlighted = row.message.id == highlightMessageId,
                        onActions = onActions,
                    )
                }
                is Row.System -> SystemNotice(row.text)
                Row.Older -> if (loadingOlder) {
                    LoadingBlock("Loading older messages…")
                } else {
                    Text(
                        text = "Load older messages",
                        style = MaterialTheme.typography.labelLarge,
                        color = Ppipac.accent,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable(onClick = onLoadOlder)
                            .padding(vertical = 12.dp),
                        textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                    )
                }
            }
        }
    }
}

/**
 * Bubble entrance, `MessageRow`'s `animateEntrance` in `message-row.tsx`:
 * slide up 10 dp, settle from 0.96 to 1 and fade in over 200 ms. The list
 * marks only a genuinely new id, and the row is keyed by message id, so a
 * recycled row cannot replay an old message. Reduced motion is not read: the
 * port has no reduced-motion source.
 */
@Composable
private fun MessageEntrance(animate: Boolean, content: @Composable () -> Unit) {
    val progress = remember { Animatable(if (animate) 0f else 1f) }
    LaunchedEffect(Unit) {
        if (progress.value < 1f) {
            progress.animateTo(
                1f,
                tween(
                    MESSAGE_ENTRANCE_MS,
                    easing = CubicBezierEasing(0.215f, 0.61f, 0.355f, 1f),
                ),
            )
        }
    }
    Box(
        Modifier.graphicsLayer {
            alpha = progress.value
            translationY = (1f - progress.value) * MESSAGE_ENTRANCE_RISE_DP.dp.toPx()
            val scale = messageEntranceScale(progress.value)
            scaleX = scale
            scaleY = scale
        },
    ) {
        content()
    }
}

/** Hex token from `lib/appearance.ts` as a Compose colour. */
private fun tokenColor(hex: String): Color {
    if (hex == "transparent") return Color.Transparent
    val raw = hex.removePrefix("#")
    val value = raw.toLong(16)
    return Color(if (raw.length <= 6) 0xFF000000L or value else value)
}

/**
 * `DaySeparator` in `chat/[id].tsx`: one variant key, three shapes — ppipac's
 * centred label between hairline rules, WhatsApp's chip, Instagram's plain
 * 12 sp text. No uppercase, no tracking.
 */
@Composable
private fun DaySeparator(label: String) {
    when (PPIPAC_VARIANT.separatorStyle) {
        SeparatorStyle.Chip -> Row(
            modifier = Modifier.fillMaxWidth().padding(vertical = 10.dp),
            horizontalArrangement = Arrangement.Center,
        ) {
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(12.dp))
                    .background(tokenColor(PPIPAC_BUBBLE_TOKENS.chipColor))
                    .padding(horizontal = 10.dp, vertical = 4.dp),
            ) {
                Text(
                    text = label,
                    style = MaterialTheme.typography.labelSmall.copy(
                        fontWeight = FontWeight.Medium,
                        fontSize = 12.sp,
                        lineHeight = 15.sp,
                    ),
                    color = Ppipac.text,
                    textAlign = TextAlign.Center,
                )
            }
        }
        SeparatorStyle.Text -> Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.Center,
        ) {
            Text(
                text = label,
                style = MaterialTheme.typography.labelSmall.copy(fontSize = 12.sp),
                color = Ppipac.muted,
                textAlign = TextAlign.Center,
            )
        }
        SeparatorStyle.Rules -> Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            HorizontalDivider(modifier = Modifier.weight(1f), thickness = 0.5.dp, color = Ppipac.rule)
            Text(
                text = label,
                style = MaterialTheme.typography.labelSmall.copy(
                    fontWeight = FontWeight.SemiBold,
                    letterSpacing = 0.sp,
                ),
                color = Ppipac.muted,
                textAlign = TextAlign.Center,
            )
            HorizontalDivider(modifier = Modifier.weight(1f), thickness = 0.5.dp, color = Ppipac.rule)
        }
    }
}

/**
 * `SystemNotice` in `message-row.tsx`: a system message or WhatsApp wait in
 * the mode's separator shape (ppipac rules, WhatsApp chip, Instagram text).
 */
@Composable
private fun SystemNotice(text: String) {
    when (PPIPAC_VARIANT.separatorStyle) {
        SeparatorStyle.Rules -> Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            HorizontalDivider(modifier = Modifier.weight(1f), thickness = 0.5.dp, color = Ppipac.rule)
            Text(
                text = text,
                style = MaterialTheme.typography.labelSmall,
                color = Ppipac.muted,
                textAlign = TextAlign.Center,
            )
            HorizontalDivider(modifier = Modifier.weight(1f), thickness = 0.5.dp, color = Ppipac.rule)
        }
        SeparatorStyle.Chip -> Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.Center,
        ) {
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .background(tokenColor(PPIPAC_BUBBLE_TOKENS.chipColor))
                    .padding(horizontal = 12.dp, vertical = 7.dp),
            ) {
                Text(
                    text = text,
                    style = MaterialTheme.typography.labelSmall,
                    color = tokenColor(PPIPAC_BUBBLE_TOKENS.chipText),
                    textAlign = TextAlign.Center,
                )
            }
        }
        SeparatorStyle.Text -> Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.Center,
        ) {
            Text(
                text = text,
                style = MaterialTheme.typography.labelSmall.copy(fontSize = 12.sp),
                color = Ppipac.muted,
                textAlign = TextAlign.Center,
            )
        }
    }
}

/**
 * One grid bubble for a sender's consecutive photos/clips (`AlbumRow` in
 * `message-row.tsx`). The bubble draws the media box inset by 4 dp, a 2 dp
 * grid gap, one fixed tile height for a mixed album, the sender label on the
 * oldest photo and the time/ticks of the newest below the grid. The port has
 * no image loader yet (row 38), so each cell still draws the attachment card;
 * the grid geometry and the time/tick corner are the row's spec.
 */
@Composable
private fun AlbumRow(
    row: Row.Album,
    downloadingMedia: String?,
    downloadProgress: Float,
    direct: Boolean,
    onOpenMedia: (Message) -> Unit,
) {
    val messages = row.messages
    val oldest = messages.first()
    val newest = messages.last()
    val outgoing = oldest.direction == "outgoing"
    val tokens = PPIPAC_BUBBLE_TOKENS
    val variant = PPIPAC_VARIANT
    val metaInk = tokenColor(bubbleMetaInk(tokens, outgoing))
    val readInk = tokenColor(tickInk(variant, Ppipac.accentHex, "#53BDEB"))
    val gutter = if (!direct && !outgoing) GROUP_GUTTER else 0
    val screenWidth = LocalConfiguration.current.screenWidthDp
    val cell = albumCellSize(screenWidth, variant.bubbleMaxWidthPct, gutter)
    val shape = if (!row.lastOfGroup) bubbleCorner else if (outgoing) {
        RoundedCornerShape(
            topStart = variant.bubbleRadius.dp,
            topEnd = variant.bubbleRadius.dp,
            bottomEnd = variant.bubbleTailRadius.dp,
            bottomStart = variant.bubbleRadius.dp,
        )
    } else {
        RoundedCornerShape(
            topStart = variant.bubbleRadius.dp,
            topEnd = variant.bubbleRadius.dp,
            bottomEnd = variant.bubbleRadius.dp,
            bottomStart = variant.bubbleTailRadius.dp,
        )
    }
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = if (outgoing) Arrangement.End else Arrangement.Start,
    ) {
        Column(horizontalAlignment = if (outgoing) Alignment.End else Alignment.Start) {
            if (row.sender != null) {
                val senderInk = senderColor(
                    oldest.senderId,
                    SenderScheme.Dark,
                    tokens.senderNameColor,
                )
                Text(
                    text = row.sender,
                    style = MaterialTheme.typography.labelSmall,
                    color = Color(android.graphics.Color.parseColor(senderInk)),
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(start = tokens.padX.dp, bottom = 2.dp),
                )
            }
            Surface(
                color = tokenColor(
                    if (outgoing) tokens.outgoingColor else tokens.incomingColor,
                ),
                shape = shape,
            ) {
                Column(Modifier.padding(4.dp)) {
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        messages.chunked(2).forEach { pair ->
                            Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                                pair.forEach { item ->
                                    Box(
                                        Modifier
                                            .size(cell.width.dp, cell.height.dp)
                                            .clip(RoundedCornerShape(10.dp)),
                                    ) {
                                        MediaCard(
                                            message = item,
                                            screenWidth = screenWidth,
                                            gutter = gutter,
                                            cellWidth = cell.width,
                                            fixedHeight = cell.height,
                                            downloading = downloadingMedia == item.media?.id,
                                            progress = if (downloadingMedia == item.media?.id) {
                                                downloadProgress
                                            } else {
                                                0f
                                            },
                                            onOpen = { onOpenMedia(item) },
                                        )
                                    }
                                }
                            }
                        }
                    }
                    Row(
                        modifier = Modifier.align(Alignment.End).padding(top = 2.dp),
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = messageTime(newest.timestamp),
                            style = MaterialTheme.typography.labelSmall,
                            color = metaInk,
                        )
                        RowTokens(newest, metaInk = metaInk, readInk = readInk)
                    }
                }
            }
        }
    }
}

/** Bubble body with link and mention spans, as RN's `linkify()` in message-row. */
@Composable
private fun LinkifiedBody(
    text: String,
    names: Map<String, String>,
    ink: Color,
    linkInk: Color,
    modifier: Modifier = Modifier,
    onTextLayout: ((TextLayoutResult) -> Unit)? = null,
) {
    val annotated = remember(text, names, ink, linkInk) {
        buildAnnotatedString {
            for (part in linkify(text, names)) {
                val start = length
                val style = when (part.kind) {
                    LinkPartKind.Link -> SpanStyle(color = linkInk, textDecoration = TextDecoration.Underline)
                    LinkPartKind.Mention -> SpanStyle(color = linkInk, fontWeight = FontWeight.Medium)
                    LinkPartKind.Text -> SpanStyle(color = ink)
                }
                withStyle(style) { append(part.value) }
                if (part.kind == LinkPartKind.Link && part.href != null) {
                    addStringAnnotation("URL", part.href, start, length)
                }
            }
        }
    }
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    val uriHandler = LocalUriHandler.current
    Text(
        text = annotated,
        style = MaterialTheme.typography.bodyLarge,
        modifier = modifier.pointerInput(annotated) {
            detectTapGestures { position ->
                val result = layout ?: return@detectTapGestures
                val offset = result.getOffsetForPosition(position)
                annotated.getStringAnnotations("URL", offset, offset).firstOrNull()?.let { annotation ->
                    uriHandler.openUri(annotation.item)
                }
            }
        },
        onTextLayout = { result ->
            layout = result
            onTextLayout?.invoke(result)
        },
    )
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Bubble(
    message: Message,
    lastOfGroup: Boolean,
    sender: String?,
    userId: String?,
    selfIds: List<String>,
    lookup: ReaderLookup,
    source: String,
    pollBusyId: String?,
    downloadingMedia: String?,
    downloadProgress: Float,
    direct: Boolean,
    showSeenBy: Boolean,
    mentionNames: Map<String, String>,
    onRetry: () -> Unit,
    onOpenMedia: (Message) -> Unit,
    onVotePoll: suspend (Message, List<String>) -> Unit,
    onClosePoll: suspend (Message) -> Unit,
    onOpenSeenBy: (Message) -> Unit,
    highlighted: Boolean = false,
    onActions: ((Message) -> Unit)? = null,
) {
    val outgoing = message.direction == "outgoing"
    val tokens = PPIPAC_BUBBLE_TOKENS
    val variant = PPIPAC_VARIANT
    val frame = bubbleFrame(tokens, variant)
    // `seenBy` in message-row.tsx: our own group bubbles show a reader line
    // whenever the readers are real: a full read or a partial delivered/sent
    // group read. A 1:1 keeps the plain ticks, an incoming bubble has nobody
    // we could list, and failed/pending sends never claim readers. With no
    // visible readers the line disappears rather than claiming "Seen by 0".
    // The line itself belongs only to the latest own message with receipts;
    // every bubble keeps its ticks, and the ticks still open the reader list.
    val seenBy = seenByForMessage(
        message,
        direct,
        SeenByOptions(names = lookup.names, phones = lookup.phones, selfIds = selfIds),
    )
    val seenByLine = if (showSeenBy) seenBy else null
    val openSeenBy: (() -> Unit)? = if (seenBy != null) {
        ({ onOpenSeenBy(message) })
    } else {
        null
    }
    // `showPoll` in message-row.tsx: a poll is a card, not a line of text.
    val showPoll = message.poll != null && !message.deleted
    val dialog = LocalDialog.current

    // `timeInside` in message-row.tsx: ppipac stamps one bubble per run
    // (`meta.everyBubble` is false), and a failed send always keeps its row.
    val showMeta = lastOfGroup || message.status == "failed" || message.failed
    val sendingAttachment = message.text.isNullOrEmpty() &&
        message.media == null &&
        message.status == "pending" &&
        !message.pendingMediaId.isNullOrEmpty()
    val body = message.text ?: when {
        message.deleted -> "Message deleted"
        sendingAttachment -> "Sending attachment"
        else -> null
    }
    // `missingMedia` in message-row.tsx: a history import skips media and a
    // live download can fail, so an attachment-less media row explains itself
    // instead of drawing an empty bubble. `mediaUnavailableText` answers null
    // for a kind that has no placeholder.
    val unavailableMedia = if (message.media == null &&
        !message.deleted &&
        message.status != "pending"
    ) {
        mediaUnavailableText(message.kind, message.mediaUnavailable, message.viewOnce)
    } else {
        null
    }
    val missingMedia = unavailableMedia != null
    // `bareEmoji` in message-row.tsx: an emoji-only message sits on the wall
    // with no fill, box, padding or radius (`bubbleEmojiBare`). The preference
    // behind it is row 34 and defaults to on.
    val bareEmoji = message.media == null &&
        !message.deleted &&
        !sendingAttachment &&
        !emojiOnlyBackground(message.text, enabled = true)
    // `bareSticker` in message-row.tsx: a sticker sits directly on the chat
    // background with no bubble padding or fill when it has no caption.
    val bareSticker = message.kind == "sticker" &&
        message.media != null &&
        message.text.isNullOrEmpty()
    val bare = bareEmoji || bareSticker
    val shape = if (bare) {
        RoundedCornerShape(0.dp)
    } else if (!lastOfGroup) {
        bubbleCorner
    } else if (outgoing) {
        RoundedCornerShape(
            topStart = variant.bubbleRadius.dp,
            topEnd = variant.bubbleRadius.dp,
            bottomEnd = variant.bubbleTailRadius.dp,
            bottomStart = variant.bubbleRadius.dp,
        )
    } else {
        RoundedCornerShape(
            topStart = variant.bubbleRadius.dp,
            topEnd = variant.bubbleRadius.dp,
            bottomEnd = variant.bubbleRadius.dp,
            bottomStart = variant.bubbleTailRadius.dp,
        )
    }
    // Body, timestamp and link ink from the bubble tokens, as message-row.tsx.
    // A bare emoji sits on the wall, so its stamp uses the wall-safe ink.
    val bodyInk = tokenColor(bubbleTextInk(tokens, outgoing))
    val linkInk = tokenColor(bubbleLinkInk(tokens, outgoing))
    val metaInk = if (bareEmoji) Ppipac.mutedStrong else tokenColor(bubbleMetaInk(tokens, outgoing))
    val readTick = tokenColor(tickInk(variant, Ppipac.accentHex, "#53BDEB"))
    val screenWidth = LocalConfiguration.current.screenWidthDp
    val gutter = if (!direct && !outgoing) GROUP_GUTTER else 0
    val mediaMaxWidth = if (message.media != null) {
        (mediaBoxWidth(screenWidth, variant.bubbleMaxWidthPct, gutter) + MEDIA_BUBBLE_PADDING * 2).dp
    } else {
        296.dp
    }
    // The time can only hug the text when the text is the last thing in the
    // bubble: media, a missing attachment, a tombstone or a failed row needs
    // the row below it.
    val timeCanHug = body != null &&
        !message.deleted &&
        !sendingAttachment &&
        message.media == null &&
        !missingMedia &&
        message.status != "failed" &&
        !message.failed

    // A row that scrolled out lost its composition state; the cache hands its
    // numbers back so it does not settle from stacked to inline again. Seed
    // once per message, exactly as `message-row.tsx` reads `measureCache`.
    val cached = remember(message.id) { measureCache.get(message.id) }
    var lineCount by remember(message.id) { mutableStateOf(cached?.lastLine?.count ?: 0) }
    var lastLineWidth by remember(message.id) { mutableStateOf(cached?.lastLine?.width ?: 0f) }
    var lastLineX by remember(message.id) { mutableStateOf(cached?.lastLine?.x ?: 0f) }
    var textBoxWidth by remember(message.id) { mutableStateOf(cached?.textBoxWidth ?: 0f) }
    var metaWidth by remember(message.id) { mutableStateOf(cached?.metaWidth ?: 0f) }
    // A one-line bubble has no slack to measure: it has to grow for the time,
    // and that switch can re-wrap the line, so latch it and never flip back.
    var timeJoinsLine by remember(message.id) { mutableStateOf(cached?.timeJoinsLine ?: false) }
    // The meta reserve wrapped the line once; stay stacked at this width.
    var timeRowWrapped by remember(message.id) { mutableStateOf(cached?.timeRowWrapped ?: false) }
    // The screen width the current numbers were measured at. The reserve
    // changes the Text's own layout width, so only an external width change
    // (rotation, split screen) drops the latch.
    var layoutScreenWidth by remember(message.id) {
        mutableStateOf(cached?.layoutScreenWidth ?: 0)
    }

    // Write through only once the row has real geometry: the first render's
    // empty measure must not overwrite a good cached entry.
    LaunchedEffect(
        message.id,
        lineCount,
        lastLineWidth,
        lastLineX,
        textBoxWidth,
        metaWidth,
        timeJoinsLine,
        timeRowWrapped,
        layoutScreenWidth,
    ) {
        if (textBoxWidth <= 0f) return@LaunchedEffect
        measureCache.set(
            message.id,
            CachedBubbleMeasure(
                lastLine = if (lineCount > 0) LastLine(lineCount, lastLineWidth, lastLineX) else null,
                textBoxWidth = textBoxWidth,
                metaWidth = metaWidth,
                timeJoinsLine = timeJoinsLine,
                timeRowWrapped = timeRowWrapped,
                layoutScreenWidth = layoutScreenWidth,
            ),
        )
    }

    val measureText: (TextLayoutResult) -> Unit = { result ->
        val width = result.size.width.toFloat()
        if (layoutScreenWidth > 0 && layoutScreenWidth != screenWidth) {
            // A measurement from another width (rotation, split screen) is not
            // valid here: drop the line, the latch and the wrapped flag.
            lineCount = 0
            lastLineWidth = 0f
            lastLineX = 0f
            timeJoinsLine = false
            timeRowWrapped = false
        }
        layoutScreenWidth = screenWidth
        // Latch only when the measurement was taken with the meta reserve
        // applied: a pre-reserve one-line measurement is just a trial. If the
        // reserve wraps the line, reject the row and keep the text readable.
        val decision = nextTimeRowDecision(
            lineCount = result.lineCount,
            previousJoinsLine = timeJoinsLine,
            previouslyWrapped = timeRowWrapped,
            metaWidth = metaWidth,
        )
        val rejected = decision.timeRowWrapped && !decision.timeJoinsLine
        timeJoinsLine = decision.timeJoinsLine
        timeRowWrapped = decision.timeRowWrapped
        textBoxWidth = width
        if (rejected) {
            // `lastLine: null` in message-row.tsx: stay stacked at this width.
            lineCount = 0
            lastLineWidth = 0f
            lastLineX = 0f
        } else {
            lineCount = result.lineCount
            val last = result.lineCount - 1
            if (last >= 0) {
                lastLineWidth = result.getLineRight(last) - result.getLineLeft(last)
                lastLineX = result.getLineLeft(last)
            }
        }
    }

    val placement = when {
        !showMeta || !timeCanHug -> MetaPlacement.Stacked
        timeJoinsLine -> MetaPlacement.Row
        lineCount > 1 &&
            metaFitsOnLastLine(lastLineWidth, textBoxWidth, metaWidth, META_GAP.toFloat(), lastLineX) ->
            MetaPlacement.Float
        else -> MetaPlacement.Stacked
    }
    val reservedMeta = if (placement == MetaPlacement.Row) {
        metaReserve(timeJoinsLine = true, metaWidth = metaWidth, gutter = META_GAP)
    } else {
        0f
    }
    val density = LocalDensity.current

    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = if (outgoing) Arrangement.End else Arrangement.Start,
    ) {
        Box(
            modifier = (if (showPoll) {
                Modifier.fillMaxWidth(variant.bubbleMaxWidthPct / 100f).widthIn(max = 296.dp)
            } else {
                Modifier.widthIn(max = mediaMaxWidth)
            }).then(
                if (onActions != null) {
                    Modifier.combinedClickable(
                        onClick = {},
                        onLongClick = { onActions(message) },
                    )
                } else {
                    Modifier
                },
            ).background(
                if (highlighted) Color(0x14D9A441) else Color.Transparent,
                shape,
            ),
        ) {
        Surface(
            color = when {
                bareEmoji || bareSticker -> Color.Transparent
                outgoing -> tokenColor(tokens.outgoingColor)
                else -> tokenColor(tokens.incomingColor)
            },
            shape = shape,
            modifier = if (showPoll) Modifier.fillMaxWidth() else Modifier,
        ) {
            val mediaBubble = message.media != null && !bareSticker
            val horizontalPadding = when {
                bare -> 0.dp
                mediaBubble -> MEDIA_BUBBLE_PADDING.dp
                else -> frame.paddingHorizontal.dp
            }
            val topPadding = when {
                bare -> 0.dp
                mediaBubble -> MEDIA_BUBBLE_PADDING.dp
                else -> frame.paddingTop.dp
            }
            val bottomPadding = when {
                bare -> 0.dp
                mediaBubble -> MEDIA_BUBBLE_PADDING.dp
                else -> frame.paddingBottom.dp
            }
            Column(
                Modifier.padding(
                    start = horizontalPadding,
                    end = horizontalPadding,
                    top = topPadding,
                    bottom = bottomPadding,
                ),
            ) {
                if (sender != null) {
                    // `senderColor(message.sender_id, scheme, senderNameColor)`:
                    // one stable colour per group author; a 1:1 keeps the
                    // mode's single token.
                    val senderInk = senderColor(
                        message.senderId,
                        SenderScheme.Dark,
                        tokens.senderNameColor,
                    )
                    Text(
                        text = sender,
                        style = MaterialTheme.typography.labelSmall,
                        color = Color(android.graphics.Color.parseColor(senderInk)),
                        fontWeight = FontWeight.SemiBold,
                    )
                }
                if (message.media != null) {
                    MediaCard(
                        message = message,
                        screenWidth = screenWidth,
                        gutter = gutter,
                        downloading = downloadingMedia == message.media.id,
                        progress = if (downloadingMedia == message.media.id) downloadProgress else 0f,
                        onOpen = {
                            if (message.viewOnce && message.viewedAt == null) {
                                dialog.show(openOnceDialog { onOpenMedia(message) })
                            } else {
                                onOpenMedia(message)
                            }
                        },
                    )
                    if (!message.text.isNullOrEmpty()) Spacer(Modifier.height(4.dp))
                }
                if (unavailableMedia != null) {
                    MissingMediaCard(kind = message.kind, text = unavailableMedia)
                    if (!message.text.isNullOrEmpty()) Spacer(Modifier.height(4.dp))
                }
                if (body != null) {
                    if (placement == MetaPlacement.Stacked) {
                        LinkifiedBody(
                            text = body,
                            names = mentionNames,
                            ink = if (message.deleted || sendingAttachment) Ppipac.muted else bodyInk,
                            linkInk = linkInk,
                            onTextLayout = measureText,
                        )
                        if (showMeta) {
                            DeliveryMeta(
                                message = message,
                                onRetry = onRetry,
                                seenBy = seenBy,
                                onOpenSeenBy = openSeenBy,
                                metaInk = metaInk,
                                readInk = readTick,
                                modifier = Modifier
                                    .align(Alignment.End)
                                    .onSizeChanged { metaWidth = it.width.toFloat() },
                            )
                        }
                    } else {
                        Box {
                            LinkifiedBody(
                                text = body,
                                names = mentionNames,
                                ink = bodyInk,
                                linkInk = linkInk,
                                modifier = Modifier.padding(
                                    end = with(density) { reservedMeta.toDp() },
                                ),
                                onTextLayout = measureText,
                            )
                            DeliveryMeta(
                                message = message,
                                onRetry = onRetry,
                                seenBy = seenBy,
                                onOpenSeenBy = openSeenBy,
                                metaInk = metaInk,
                                readInk = readTick,
                                modifier = Modifier
                                    .align(Alignment.BottomEnd)
                                    .onSizeChanged { metaWidth = it.width.toFloat() },
                            )
                        }
                    }
                } else {
                    if (showPoll && message.poll != null) {
                        PollCard(
                            poll = message.poll,
                            userId = userId,
                            source = source,
                            isMine = outgoing,
                            busy = pollBusyId == message.id,
                            onVote = { optionIds -> onVotePoll(message, optionIds) },
                            onClose = { onClosePoll(message) },
                        )
                    }
                    if (showMeta) {
                        DeliveryMeta(
                            message = message,
                            onRetry = onRetry,
                            seenBy = seenBy,
                            onOpenSeenBy = openSeenBy,
                            metaInk = metaInk,
                            readInk = readTick,
                            modifier = Modifier
                                .align(Alignment.End)
                                .onSizeChanged { metaWidth = it.width.toFloat() },
                        )
                    }
                }
                if (seenByLine != null) {
                    Text(
                        text = seenByLine,
                        style = MaterialTheme.typography.labelSmall,
                        color = Ppipac.mutedStrong,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier
                            .align(Alignment.End)
                            .clickable(enabled = openSeenBy != null) { openSeenBy?.invoke() }
                            .padding(horizontal = 4.dp)
                            .padding(top = 2.dp),
                    )
                }
            }
        }
        }
    }

}

/**
 * The media surface from `media-view.tsx`. An image/video sticker preview
 * fits `mediaBoxSize()` in the bubble and breathes the kind mark on the bubble
 * fill while the port has no image loader yet (row 38); a missing thumbnail,
 * a document or audio keeps the attachment card, and the view-once policy
 * gates what the tap is allowed to do.
 */
@Composable
private fun MediaCard(
    message: Message,
    screenWidth: Int,
    gutter: Int,
    downloading: Boolean,
    progress: Float,
    onOpen: () -> Unit,
    cellWidth: Int? = null,
    fixedHeight: Int? = null,
) {
    val media = message.media ?: return
    val preview = mediaPreview(
        MediaPreviewInput(
            viewOnce = message.viewOnce,
            viewed = message.viewedAt != null,
            opened = false,
            revealed = false,
            keepViewOnce = KEEP_VIEW_ONCE_DEFAULT,
            thumbnailAvailable = previewThumbnailAvailable(
                media.kind,
                media.thumbnailAvailable,
                message.viewOnce,
            ),
        ),
    )
    if (preview == MediaPreview.Consumed) {
        Column(Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
            Text("Already viewed", style = MaterialTheme.typography.bodyLarge, color = Ppipac.muted)
            Text(
                "Not kept on this server",
                style = MaterialTheme.typography.labelSmall,
                color = Ppipac.mutedStrong,
            )
        }
        return
    }
    val label = mediaKindLabel(media.kind)
    val unopened = message.viewOnce && message.viewedAt == null
    val thumbSource = media.kind == "image" || media.kind == "sticker" || media.kind == "video"
    val isSticker = media.kind == "sticker"
    val useThumb = media.thumbnailAvailable && preview == MediaPreview.Normal
    val canPreview = thumbSource &&
        (useThumb || (isSticker && preview == MediaPreview.Normal))
    val cardDescription = if (unopened) {
        "View-once ${label.lowercase()}. Tap to view once."
    } else {
        null
    }
    val meta = buildString {
        append(label)
        append(" · ").append(formatBytes(media.sizeBytes))
        media.durationMs?.let { append(" · ").append(formatDuration(it)) }
    }

    if (!unopened && canPreview) {
        val tokens = PPIPAC_BUBBLE_TOKENS
        val box = mediaBoxSize(
            screenWidth,
            PPIPAC_VARIANT.bubbleMaxWidthPct,
            gutter,
            media,
            cellWidth,
            fixedHeight,
        )
        val bubbleFill = tokenColor(
            if (message.direction == "outgoing") tokens.outgoingColor else tokens.incomingColor,
        )
        val boxShape = if (isSticker) RoundedCornerShape(0.dp) else RoundedCornerShape(14.dp)
        Box(
            modifier = Modifier
                .size(box.width.dp, box.height.dp)
                .clip(boxShape)
                .background(if (isSticker) Color.Transparent else bubbleFill)
                .clickable(enabled = !downloading, onClick = onOpen)
                .semantics {
                    contentDescription = "$label, ${media.fileName ?: label}, " +
                        formatBytes(media.sizeBytes)
                },
            contentAlignment = Alignment.Center,
        ) {
            // The placeholder while the thumbnail would be loading: the
            // bubble's own fill and the kind mark breathing 12→18 % opacity.
            MediaLoadingMark(media.kind)
            if (media.kind == "video" && downloading) {
                VideoDownloadOverlay(progress)
            }
        }
        return
    }

    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(Ppipac.raised)
            .clickable(enabled = !downloading, onClick = onOpen)
            .then(
                if (cardDescription != null) {
                    Modifier.semantics { contentDescription = cardDescription }
                } else {
                    Modifier
                },
            )
            .padding(8.dp),
    ) {
        if (unopened) {
            Text("Tap to view once", style = MaterialTheme.typography.bodyLarge, color = Ppipac.text)
        } else {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Column(Modifier.weight(1f)) {
                    Text(
                        text = media.fileName ?: label,
                        style = MaterialTheme.typography.bodyLarge,
                        color = Ppipac.text,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = meta,
                        style = MaterialTheme.typography.labelSmall,
                        color = Ppipac.mutedStrong,
                    )
                }
                if (downloading) {
                    CircularProgressIndicator(
                        progress = { progress },
                        modifier = Modifier.size(18.dp),
                        color = Ppipac.muted,
                        strokeWidth = 2.dp,
                    )
                } else {
                    Icon(
                        Icons.Filled.KeyboardArrowDown,
                        contentDescription = null,
                        tint = Ppipac.muted,
                        modifier = Modifier.size(18.dp),
                    )
                }
            }
        }
        if (downloading) {
            Spacer(Modifier.height(6.dp))
            // A clip is fetched before it can play; say so over the card
            // instead of leaving a tap that looks ignored for the download.
            if (media.kind == "video") {
                Text(
                    text = videoLoadingLabel(progress),
                    style = MaterialTheme.typography.labelSmall,
                    color = Ppipac.mutedStrong,
                )
                Spacer(Modifier.height(4.dp))
            }
            LinearProgressIndicator(
                progress = { progress },
                modifier = Modifier.fillMaxWidth().height(3.dp),
                color = Ppipac.accent,
                trackColor = Ppipac.tintSoft,
            )
        }
    }
}

/**
 * `MediaLoading` in `media-view.tsx`: the kind mark at 30 dp breathing between
 * 12 % and 18 % opacity. Material's core icon set has no media glyphs, so the
 * label's initial stands in for the kind icon, as on the missing-media card.
 */
@Composable
private fun MediaLoadingMark(kind: String) {
    val transition = rememberInfiniteTransition(label = "mediaLoading")
    val pulse = transition.animateFloat(
        initialValue = 0.12f,
        targetValue = 0.18f,
        animationSpec = infiniteRepeatable(tween(900), RepeatMode.Reverse),
        label = "pulse",
    )
    Text(
        text = mediaKindLabel(kind).take(1),
        style = MaterialTheme.typography.headlineSmall.copy(fontSize = 30.sp),
        color = Ppipac.text.copy(alpha = pulse.value),
        fontWeight = FontWeight.SemiBold,
    )
}

/** The clip download overlay in `media-view.tsx`, over the poster box. */
@Composable
private fun VideoDownloadOverlay(progress: Float) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .clip(RoundedCornerShape(14.dp))
            .background(Color(0x7A000000)),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
        ) {
            CircularProgressIndicator(
                modifier = Modifier.size(18.dp),
                color = Ppipac.text,
                strokeWidth = 2.dp,
            )
            Text(
                text = videoLoadingLabel(progress),
                style = MaterialTheme.typography.labelSmall,
                color = Ppipac.text,
            )
            LinearProgressIndicator(
                progress = { progress },
                modifier = Modifier
                    .fillMaxWidth(0.76f)
                    .widthIn(max = 180.dp)
                    .height(3.dp),
                color = Ppipac.accent,
                trackColor = Ppipac.tintSoft,
            )
        }
    }
}

/**
 * The placeholder for an attachment the server never archived, from the
 * `missingMedia` branch of `message-row.tsx`. The kind glyph is the label's
 * initial: material-icons-core has no image/video/audio/document icon and the
 * build deliberately does not add material-icons-extended.
 */
/** Neutral eye icon for a withheld view-once placeholder. */
@Composable
private fun EyeGlyph(color: Color, size: Dp, modifier: Modifier = Modifier) {
    Canvas(modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        drawOval(
            color = color,
            topLeft = Offset(w * 0.08f, h * 0.28f),
            size = androidx.compose.ui.geometry.Size(w * 0.84f, h * 0.44f),
            style = Stroke(width = w * 0.1f),
        )
        drawCircle(color = color, radius = w * 0.13f, center = Offset(w * 0.5f, h * 0.5f))
    }
}

@Composable
private fun MissingMediaCard(kind: String, text: MediaUnavailableText) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        modifier = Modifier
            .widthIn(min = 190.dp)
            .padding(vertical = 5.dp, horizontal = 1.dp),
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .size(34.dp)
                .clip(RoundedCornerShape(9.dp))
                .background(Ppipac.tintSoft),
        ) {
            if (text.genericViewOnce) {
                EyeGlyph(color = Ppipac.muted, size = 18.dp)
            } else {
                Text(
                    text = mediaKindLabel(kind).take(1),
                    style = MaterialTheme.typography.labelSmall,
                    color = Ppipac.muted,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
        Column(
            verticalArrangement = Arrangement.spacedBy(1.dp),
            modifier = Modifier.weight(1f, fill = false),
        ) {
            Text(
                text = text.title,
                style = MaterialTheme.typography.bodyLarge,
                color = Ppipac.text,
                fontWeight = FontWeight.Medium,
            )
            Text(
                text = text.detail,
                style = MaterialTheme.typography.labelSmall,
                color = Ppipac.muted,
            )
        }
    }
}

/**
 * The bubble's time/tick corner, or the failure row. `message-row.tsx` swaps
 * the whole node while a send is failed: a danger dot, "Not sent" and, on the
 * local row, a retry. No time is drawn in that state.
 */
/**
 * The poll card from `components/poll-card.tsx`: question, instruction,
 * options with a result bar and this account's ballot, the tally footer and
 * the actions. The rules it reads live in `data/Poll.kt`; the card owns only
 * the transient selection, pending and error state, exactly as RN does.
 */
@Composable
private fun PollCard(
    poll: Poll,
    userId: String?,
    source: String,
    isMine: Boolean,
    busy: Boolean,
    onVote: suspend (List<String>) -> Unit,
    onClose: suspend () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val voterId = userId.orEmpty()
    val mine = remember(poll, userId) { selectedPollOptions(poll, voterId) }
    var selected by remember(poll.id) { mutableStateOf(mine) }
    var pending by remember(poll.id) { mutableStateOf(false) }
    var error by remember(poll.id) { mutableStateOf<String?>(null) }
    var votesOpen by remember(poll.id) { mutableStateOf(false) }
    // A new ballot from the server (or the optimistic patch) is the truth;
    // only a rejected tap is rolled back locally.
    LaunchedEffect(mine) { selected = mine }

    val tally = pollTally(poll)
    val affordance = pollVoteAffordance(poll, voterId, canVoteInPoll(poll))
    val acceptingVotes = affordance != PollVoteAffordance.ReadOnly
    val settled = affordance == PollVoteAffordance.Settled
    val hint = pollHint(poll, affordance)
    val submitting = pending || busy
    // A native single-choice poll is one tap; the others keep an explicit
    // submit so a multi-select can be finished.
    val instant = acceptingVotes && poll.native && !poll.multiple
    val changed = !sameBallot(selected, mine)
    val removing = mine.isNotEmpty() && selected.isEmpty()
    val canClose = canClosePoll(poll, isMine)
    val canViewVotes = canViewPollVotes(poll)
    val voterGroups = if (canViewVotes) pollVoterGroups(poll) else emptyList()
    val footer = pollFooter(poll, tally)

    fun cast(optionIds: List<String>, previous: List<String>) {
        if (!acceptingVotes || submitting) return
        error = null
        pending = true
        scope.launch {
            try {
                onVote(optionIds)
            } catch (cause: Exception) {
                // Never keep a selection the server refused; explain inline.
                val failure = pollVoteFailure(previous, cause, source)
                selected = failure.selected
                error = failure.error
            } finally {
                pending = false
            }
        }
    }

    fun press(optionId: String) {
        if (!acceptingVotes || submitting) return
        if (!instant) {
            selected = nextPollBallot(poll, selected, optionId)
            return
        }
        // A ballot is a replacement, not an addition: send the whole new
        // selection, and an empty one when the current option is tapped again.
        val next = ballotToSend(poll, selected, optionId, submitting) ?: return
        val previous = selected
        selected = next
        cast(next, previous)
    }

    Column(
        modifier = Modifier.fillMaxWidth().padding(top = 1.dp),
        verticalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Text(
            text = poll.question,
            style = MaterialTheme.typography.bodyLarge.copy(
                fontWeight = FontWeight.Medium,
                fontSize = 16.sp,
                lineHeight = 21.sp,
            ),
            color = Ppipac.text,
        )
        if (acceptingVotes) {
            Text(pollPrompt(poll), style = pollMicro(), color = Ppipac.muted)
        }
        Column(
            modifier = Modifier.padding(top = 1.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            poll.options.forEach { option ->
                val count = tally.counts.firstOrNull { it.optionId == option.id }?.count ?: 0
                val percent = if (tally.known) pollPercent(count, tally.total) else 0
                PollOptionRow(
                    text = option.text,
                    countLabel = pollCountLabel(count, tally) +
                        if (tally.known && tally.total > 0) " · $percent%" else "",
                    percent = if (tally.known) percent else 0,
                    checked = selected.contains(option.id),
                    settled = settled,
                    acceptingVotes = acceptingVotes,
                    readOnly = affordance == PollVoteAffordance.ReadOnly,
                    multiple = poll.multiple,
                    voterSummary = pollVoterSummary(votersForOption(poll, option.id)),
                    onClick = { press(option.id) },
                )
            }
        }
        if (canViewVotes) {
            TextButton(onClick = { votesOpen = true }) {
                Text("View votes", color = Ppipac.success)
            }
        }
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = footer,
                style = pollMicro(),
                color = Ppipac.muted,
                modifier = Modifier.weight(1f),
            )
            if (submitting) {
                Text("Saving…", style = pollMicro(), color = Ppipac.muted)
            } else if (hint != null) {
                Text(hint, style = pollMicro(), color = Ppipac.muted)
            }
        }
        if (error != null) {
            Text(
                text = error.orEmpty(),
                style = pollMicro(),
                color = if (isOfflineNotice(error)) Ppipac.success else Ppipac.danger,
            )
        }
        if (acceptingVotes && !instant && changed) {
            TextButton(onClick = { cast(selected, mine) }, enabled = !submitting) {
                Text(
                    text = if (submitting) "Saving…" else if (removing) "Remove vote" else "Vote",
                    color = Ppipac.text,
                )
            }
        }
        if (canClose) {
            TextButton(
                onClick = { scope.launch { onClose() } },
                enabled = !busy,
            ) {
                Text(if (busy) "Closing…" else "Close poll", color = Ppipac.success)
            }
        }
        if (votesOpen) {
            PollVotesSheet(poll = poll, groups = voterGroups, onClose = { votesOpen = false })
        }
    }
}

/**
 * The votes sheet behind "View votes", `Sheet` in `poll-card.tsx`: the poll
 * question, then one group per option with its voters (initials avatar and
 * name, fallback label for nameless voters). Anonymous polls are included, and
 * any poll with at least one voter opens it.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PollVotesSheet(
    poll: Poll,
    groups: List<PollVoterGroup>,
    onClose: () -> Unit,
) {
    val sheetState = rememberModalBottomSheetState()
    val tally = pollTally(poll)
    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = sheetState,
        containerColor = Ppipac.surface,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(bottom = 24.dp)
                .verticalScroll(rememberScrollState()),
        ) {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) {
                Text(
                    text = "Votes",
                    style = MaterialTheme.typography.headlineSmall.copy(fontSize = 20.sp),
                    color = Ppipac.text,
                )
                Text(
                    text = poll.question,
                    style = pollMicro(),
                    color = Ppipac.muted,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            groups.forEach { group ->
                Column(Modifier.padding(top = 12.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = group.option.text,
                            style = MaterialTheme.typography.bodyLarge,
                            color = Ppipac.text,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f),
                        )
                        Text(
                            text = pollCountLabel(group.count, tally),
                            style = pollMicro(),
                            color = Ppipac.muted,
                        )
                    }
                    group.voters.forEach { voter ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 16.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            val label = pollVoterLabel(voter)
                            Box(
                                contentAlignment = Alignment.Center,
                                modifier = Modifier
                                    .size(26.dp)
                                    .background(
                                        Color(android.graphics.Color.parseColor(colorForKey(voter.id))),
                                        CircleShape,
                                    ),
                            ) {
                                Text(
                                    text = initials(label),
                                    style = MaterialTheme.typography.labelSmall,
                                    color = Ppipac.ground,
                                    fontWeight = FontWeight.SemiBold,
                                )
                            }
                            Text(
                                text = label,
                                style = MaterialTheme.typography.bodyMedium,
                                color = Ppipac.text,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }
        }
    }
}

/** `AppText variant="micro"`: 11 sp with no tracking. */
@Composable
private fun pollMicro() = MaterialTheme.typography.labelSmall.copy(letterSpacing = 0.sp)

@Composable
private fun PollOptionRow(
    text: String,
    countLabel: String,
    percent: Int,
    checked: Boolean,
    settled: Boolean,
    acceptingVotes: Boolean,
    readOnly: Boolean,
    multiple: Boolean,
    voterSummary: PollVoterSummary,
    onClick: () -> Unit,
) {
    // The result bar grows with a fraction instead of a width change, so a vote
    // never re-lays-out the option row; it is anchored left.
    val fill by animateFloatAsState(
        targetValue = percent / 100f,
        animationSpec = tween(POLL_BAR_MS, easing = FastOutSlowInEasing),
        label = "pollBar",
    )
    val checkShape = RoundedCornerShape(if (multiple) 3.dp else 8.dp)
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .clickable(enabled = acceptingVotes, onClick = onClick)
            .padding(vertical = 6.dp, horizontal = 7.dp),
    ) {
        // A white wash has to read on both bubble fills, so it is the rule
        // colour, not a palette surface.
        Box(Modifier.matchParentSize()) {
            Box(
                Modifier
                    .fillMaxHeight()
                    .fillMaxWidth(fill)
                    .background(Ppipac.rule),
            )
        }
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Box(
                    modifier = Modifier
                        .size(15.dp)
                        .clip(checkShape)
                        .background(
                            if (checked && acceptingVotes) Ppipac.accent else Color.Transparent,
                        )
                        .border(
                            width = if (acceptingVotes) 1.5.dp else 1.dp,
                            color = when {
                                checked && acceptingVotes -> Ppipac.accent
                                readOnly -> Ppipac.ruleStrong
                                acceptingVotes -> Ppipac.accent
                                else -> Ppipac.edge
                            },
                            shape = checkShape,
                        ),
                    contentAlignment = Alignment.Center,
                ) {
                    if (checked) {
                        Icon(
                            Icons.Filled.Check,
                            contentDescription = null,
                            tint = if (acceptingVotes) Ppipac.accentInk else Ppipac.muted,
                            modifier = Modifier.size(10.dp),
                        )
                    }
                }
                Text(
                    text = text,
                    style = MaterialTheme.typography.bodyLarge.copy(
                        fontSize = 14.sp,
                        lineHeight = 19.sp,
                        fontWeight = if (checked) FontWeight.Medium else FontWeight.Normal,
                    ),
                    color = Ppipac.text,
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                Text(countLabel, style = pollMicro(), color = Ppipac.muted)
            }
            if (checked && settled) {
                Text(
                    "Your vote",
                    style = pollMicro(),
                    color = Ppipac.mutedStrong,
                    modifier = Modifier.padding(start = 23.dp),
                )
            }
            if (voterSummary.labels.isNotEmpty()) {
                Text(
                    text = voterSummary.labels.joinToString(", ") +
                        if (voterSummary.extra > 0) " +${voterSummary.extra}" else "",
                    style = pollMicro(),
                    color = Ppipac.muted,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(start = 23.dp),
                )
            }
        }
    }
}

/**
 * The result bar settles over `motion.duration.base`. Reduced motion is not
 * read: the port has no reduced-motion source.
 */
private const val POLL_BAR_MS = 220

@Composable
private fun DeliveryMeta(
    message: Message,
    onRetry: () -> Unit,
    seenBy: String? = null,
    onOpenSeenBy: (() -> Unit)? = null,
    metaInk: Color = Ppipac.muted,
    readInk: Color = Ppipac.accent,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (message.status == "failed" || message.failed) {
            Box(Modifier.size(6.dp).background(Ppipac.danger, RoundedCornerShape(50)))
            Text(
                text = "Not sent",
                style = MaterialTheme.typography.labelSmall,
                color = Ppipac.danger,
            )
            if (MessageCache.canRetryMessage(message)) {
                Text(
                    text = "Try again",
                    style = MaterialTheme.typography.labelSmall,
                    color = Ppipac.danger,
                    modifier = Modifier
                        .clickable(onClick = onRetry)
                        .padding(horizontal = 2.dp),
                )
            }
        } else {
            if (isMessagePinned(message, System.currentTimeMillis())) {
                PinGlyph(
                    color = metaInk,
                    size = 11.dp,
                    modifier = Modifier.semantics { contentDescription = "Pinned message" },
                )
            }
            Text(
                text = messageTime(message.timestamp),
                style = MaterialTheme.typography.labelSmall,
                color = metaInk,
            )
            RowTokens(
                message,
                seenBy = seenBy,
                onOpen = onOpenSeenBy,
                metaInk = metaInk,
                readInk = readInk,
            )
        }
    }
}

/**
 * Delivery ticks, one per state, as `message-row.tsx` draws them: two accent
 * ticks when read, two muted when delivered, one muted when sent. Anything
 * else (pending, unknown) gets RN's clock, which material-icons-core does not
 * have, so the dot stands in. A failed row is [DeliveryMeta]'s failure row.
 *
 * When [onOpen] is set (an outgoing group message with readers), the whole
 * tick node becomes the compact entry to the reader list, labelled with
 * [seenBy]; without readers it stays a plain status glyph.
 */
@Composable
private fun RowTokens(
    message: Message,
    seenBy: String? = null,
    onOpen: (() -> Unit)? = null,
    metaInk: Color = Ppipac.muted,
    readInk: Color = Ppipac.accent,
) {
    if (message.direction != "outgoing") return
    val icon = when (message.status) {
        "read", "delivered" -> Tick.Double
        "sent" -> Tick.Single
        else -> null
    }
    val tint = if (message.status == "read") readInk else metaInk
    // `StatusTick` in message-row.tsx: a status change on the same message
    // fades and scales the glyph in; mounting or a new id lands at rest.
    val progress = remember { Animatable(1f) }
    var previousId by remember { mutableStateOf(message.id) }
    var previousStatus by remember { mutableStateOf(message.status) }
    LaunchedEffect(message.id, message.status) {
        val animate = tickTransitionAnimates(
            previousId = previousId,
            previousStatus = previousStatus,
            messageId = message.id,
            status = message.status,
        )
        previousId = message.id
        previousStatus = message.status
        if (animate) {
            progress.snapTo(0f)
            progress.animateTo(
                1f,
                tween(
                    TICK_TRANSITION_MS,
                    easing = CubicBezierEasing(0.215f, 0.61f, 0.355f, 1f),
                ),
            )
        } else {
            progress.snapTo(1f)
        }
    }
    val ticks: @Composable () -> Unit = {
        Box(
            Modifier.graphicsLayer {
                alpha = tickOpacity(progress.value)
                scaleX = tickScale(progress.value)
                scaleY = tickScale(progress.value)
            },
        ) {
            if (icon == null) {
                Box(Modifier.size(8.dp).background(metaInk.copy(alpha = 0.6f), RoundedCornerShape(50)))
            } else if (icon == Tick.Double) {
                // material-icons-core has no DoneAll; two ticks read the same.
                Row {
                    Icon(Icons.Filled.Done, contentDescription = null, tint = tint, modifier = Modifier.size(11.dp))
                    Icon(
                        Icons.Filled.Done,
                        contentDescription = null,
                        tint = tint,
                        modifier = Modifier
                            .size(11.dp)
                            .offset(x = (-2).dp),
                    )
                }
            } else {
                Icon(Icons.Filled.Done, contentDescription = null, tint = tint, modifier = Modifier.size(12.dp))
            }
        }
    }
    if (onOpen != null) {
        Box(
            modifier = Modifier
                .clickable(role = Role.Button, onClick = onOpen)
                .semantics { contentDescription = seenBy ?: "Delivery status" },
        ) {
            ticks()
        }
    } else {
        Box(Modifier.semantics { contentDescription = message.status }) {
            ticks()
        }
    }
}

/**
 * Who read one outgoing group message, from `components/seen-by-sheet.tsx`:
 * the title and reader count, then a row per reader (initials avatar, resolved
 * name, the time they read it) and the empty copy when WhatsApp sent none.
 * Opened from the bubble's reader line or its ticks.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SeenBySheet(
    message: Message,
    selfIds: List<String>,
    lookup: ReaderLookup,
    onClose: () -> Unit,
) {
    val ownIds = if (message.senderId.isNotEmpty()) selfIds + message.senderId else selfIds
    val readers = normalizeReaders(message.reads, ownIds)
    val sheetState = rememberModalBottomSheetState()
    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = sheetState,
        containerColor = Ppipac.surface,
    ) {
        Column(Modifier.fillMaxWidth().padding(bottom = 24.dp)) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = 16.dp, end = 4.dp, bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text(
                        text = "Seen by",
                        style = MaterialTheme.typography.headlineSmall.copy(fontSize = 20.sp),
                        color = Ppipac.text,
                    )
                    Text(
                        text = if (readers.size == 1) "1 person" else "${readers.size} people",
                        style = MaterialTheme.typography.labelSmall,
                        color = Ppipac.mutedStrong,
                    )
                }
                IconButton(onClick = onClose) {
                    Icon(Icons.Filled.Close, contentDescription = "Close readers", tint = Ppipac.mutedStrong)
                }
            }
            if (readers.isEmpty()) {
                Text(
                    text = "WhatsApp has not sent any reader details for this message.",
                    style = MaterialTheme.typography.bodyLarge,
                    color = Ppipac.mutedStrong,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                )
            }
            readers.forEach { reader ->
                Row(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .size(38.dp)
                            .background(
                                Color(android.graphics.Color.parseColor(colorForKey(reader.remoteId))),
                                CircleShape,
                            ),
                    ) {
                        Text(
                            text = initials(readerLabel(reader, lookup)),
                            style = MaterialTheme.typography.labelLarge,
                            color = Ppipac.ground,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                    Column(Modifier.weight(1f)) {
                        Text(
                            text = readerLabel(reader, lookup),
                            style = MaterialTheme.typography.bodyLarge,
                            color = Ppipac.text,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            text = formatFullTimestamp(reader.readAt),
                            style = MaterialTheme.typography.labelSmall,
                            color = Ppipac.mutedStrong,
                        )
                    }
                }
                HorizontalDivider(color = Ppipac.rule)
            }
        }
    }
}

/* ---------------------------------------------------------------- composer */

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Composer(
    state: UiState,
    onDraft: (String) -> Unit,
    onViewOnce: (Boolean) -> Unit,
    viewOnceAllowed: Boolean,
    onSend: () -> Unit,
    onAttachPhotos: (List<Uri>) -> Unit,
    onAttachFiles: (List<Uri>) -> Unit,
    onCreatePoll: () -> Unit,
    onRemoveStaged: (String) -> Unit,
    bottomInset: WindowInsets,
) {
    var attachMenu by remember { mutableStateOf(false) }
    val photoPicker = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
        if (uris.isNotEmpty()) onAttachPhotos(uris)
    }
    val filePicker = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
        if (uris.isNotEmpty()) onAttachFiles(uris)
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(Ppipac.ground)
            .windowInsetsPadding(bottomInset)
            .padding(horizontal = 12.dp, vertical = 8.dp),
    ) {
        if (state.staged.isNotEmpty() || state.uploading) {
            Column(
                verticalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier.padding(bottom = 8.dp),
            ) {
                state.staged.forEach { item ->
                    StagedChip(item = item, onRemove = { onRemoveStaged(item.key) })
                }
                if (state.uploading) {
                    Column {
                        Text(
                            text = "Uploading attachment",
                            style = MaterialTheme.typography.labelSmall,
                            color = Ppipac.mutedStrong,
                        )
                        Spacer(Modifier.height(4.dp))
                        LinearProgressIndicator(
                            progress = { state.uploadProgress / 100f },
                            modifier = Modifier.fillMaxWidth().height(3.dp),
                            color = Ppipac.accent,
                            trackColor = Ppipac.tintSoft,
                        )
                    }
                }
            }
        }
        if (attachMenu) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                modifier = Modifier.padding(bottom = 4.dp),
            ) {
                TextButton(onClick = {
                    attachMenu = false
                    photoPicker.launch("image/*")
                }) { Text("Photo", color = Ppipac.accent) }
                TextButton(onClick = {
                    attachMenu = false
                    filePicker.launch("*/*")
                }) { Text("File", color = Ppipac.accent) }
                TextButton(onClick = {
                    attachMenu = false
                    onCreatePoll()
                }) { Text("Poll", color = Ppipac.accent) }
            }
        }
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Surface(
                color = Ppipac.bubbleIn,
                shape = RoundedCornerShape(22.dp),
                modifier = Modifier.weight(1f),
            ) {
                Row(verticalAlignment = Alignment.Bottom) {
                    Box(
                        Modifier
                            .weight(1f)
                            .heightIn(min = 44.dp)
                            .padding(start = 16.dp, top = 11.dp, bottom = 11.dp),
                        contentAlignment = Alignment.CenterStart,
                    ) {
                        if (state.draft.isEmpty()) {
                            Text(
                                text = if (state.staged.isNotEmpty()) "Add a caption" else "Write a message",
                                style = MaterialTheme.typography.bodyLarge,
                                color = Ppipac.edge,
                            )
                        }
                        BasicTextField(
                            value = state.draft,
                            onValueChange = onDraft,
                            textStyle = MaterialTheme.typography.bodyLarge.copy(color = Ppipac.text),
                            cursorBrush = SolidColor(Ppipac.accent),
                            maxLines = 5,
                            keyboardOptions = KeyboardOptions(
                                capitalization = KeyboardCapitalization.Sentences,
                                imeAction = ImeAction.Default,
                            ),
                            keyboardActions = KeyboardActions(),
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                    if (!state.demo) {
                        IconButton(
                            onClick = { attachMenu = !attachMenu },
                            enabled = !state.uploading,
                            modifier = Modifier.size(44.dp),
                        ) {
                            Icon(
                                Icons.Filled.Add,
                                contentDescription = "Attach",
                                tint = if (state.uploading) Ppipac.muted else Ppipac.mutedStrong,
                                modifier = Modifier.size(20.dp),
                            )
                        }
                    }
                }
            }
            FilledIconButton(
                onClick = onSend,
                enabled = state.canSend,
                colors = IconButtonDefaults.filledIconButtonColors(
                    containerColor = Ppipac.accent,
                    contentColor = Ppipac.accentInk,
                    disabledContainerColor = Ppipac.raised,
                    disabledContentColor = Ppipac.muted,
                ),
                modifier = Modifier.size(44.dp),
            ) {
                Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "Send message", modifier = Modifier.size(19.dp))
            }
        }
        val firstKind = state.staged.firstOrNull()?.kind
        if (state.staged.isNotEmpty() &&
            viewOnceAllowed &&
            (firstKind == "image" || firstKind == "video" || firstKind == "audio")
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.padding(top = 6.dp),
            ) {
                Checkbox(
                    checked = state.viewOnce,
                    onCheckedChange = onViewOnce,
                    colors = CheckboxDefaults.colors(
                        checkedColor = Ppipac.accent,
                        uncheckedColor = Ppipac.mutedStrong,
                        checkmarkColor = Ppipac.accentInk,
                    ),
                )
                Column(Modifier.weight(1f)) {
                    Text(
                        text = "Send as view once",
                        style = MaterialTheme.typography.bodyMedium,
                        color = Ppipac.text,
                    )
                    // `preferences["archive.keep_view_once"] !== false`: the
                    // preference is row 34/8 and defaults to kept.
                    Text(
                        text = "View once · the server keeps an archived copy",
                        style = MaterialTheme.typography.labelSmall,
                        color = Ppipac.mutedStrong,
                    )
                }
            }
        }
    }
}

/** One staged attachment: uploading ring, failed note, or landed size. */
@Composable
private fun StagedChip(item: StagedMedia, onRemove: () -> Unit) {
    Surface(color = Ppipac.raised, shape = RoundedCornerShape(10.dp)) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.padding(start = 10.dp, end = 2.dp, top = 2.dp, bottom = 2.dp),
        ) {
            Column(Modifier.weight(1f)) {
                Text(
                    text = item.name,
                    style = MaterialTheme.typography.bodyMedium,
                    color = Ppipac.text,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                when (item.upload.phase) {
                    UploadPhase.Uploading -> {
                        LinearProgressIndicator(
                            progress = { ringFraction(item.upload) },
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(top = 2.dp, bottom = 2.dp)
                                .height(3.dp),
                            color = Ppipac.accent,
                            trackColor = Ppipac.tintSoft,
                        )
                    }
                    UploadPhase.Failed -> {
                        Text(
                            text = "Upload failed",
                            style = MaterialTheme.typography.labelSmall,
                            color = Ppipac.danger,
                        )
                    }
                    UploadPhase.Done -> {
                        val size = item.media?.sizeBytes ?: item.size ?: 0L
                        Text(
                            text = formatBytes(size),
                            style = MaterialTheme.typography.labelSmall,
                            color = Ppipac.mutedStrong,
                        )
                    }
                }
            }
            if (item.upload.phase == UploadPhase.Failed) {
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .padding(start = 6.dp)
                        .size(14.dp)
                        .background(Ppipac.danger, CircleShape),
                ) {
                    Text(
                        text = "!",
                        style = MaterialTheme.typography.labelSmall,
                        color = Ppipac.ground,
                    )
                }
            }
            IconButton(onClick = onRemove, modifier = Modifier.size(32.dp)) {
                Icon(
                    Icons.Filled.Close,
                    contentDescription = "Remove attachment",
                    tint = Ppipac.muted,
                    modifier = Modifier.size(16.dp),
                )
            }
        }
    }
}

/* ------------------------------------------------------------------ pin */

/** Minimal pushpin glyph (material-icons-core has no pin icon). */
@Composable
private fun PinGlyph(
    color: Color,
    size: Dp,
    modifier: Modifier = Modifier,
) {
    Canvas(modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        drawCircle(color = color, radius = w * 0.27f, center = Offset(w * 0.5f, h * 0.34f))
        drawLine(
            color = color,
            start = Offset(w * 0.5f, h * 0.56f),
            end = Offset(w * 0.5f, h * 0.92f),
            strokeWidth = w * 0.12f,
            cap = StrokeCap.Round,
        )
    }
}

/** The pinned-message banner at the top of the chat (`styles.pinnedBanner`). */
@Composable
private fun PinnedBanner(
    pin: PinnedMessageSummary,
    author: String,
    index: Int,
    count: Int,
    onJump: () -> Unit,
    onPrev: () -> Unit,
    onNext: () -> Unit,
    onUnpin: () -> Unit,
) {
    Column(Modifier.fillMaxWidth().background(Ppipac.sunk)) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(start = 14.dp, end = 6.dp)
                .padding(vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(
                modifier = Modifier
                    .weight(1f)
                    .clickable(role = Role.Button, onClick = onJump)
                    .semantics {
                        contentDescription = "Jump to pinned message: ${pinSnippet(pin)}"
                    }
                    .heightIn(min = 38.dp)
                    .padding(vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                PinGlyph(color = Ppipac.muted, size = 16.dp)
                Column(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(1.dp),
                ) {
                    Text(
                        text = "Pinned by $author",
                        style = MaterialTheme.typography.labelSmall,
                        color = Ppipac.muted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = pinSnippet(pin),
                        style = MaterialTheme.typography.bodyLarge,
                        color = Ppipac.text,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            if (count > 1) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .size(width = 26.dp, height = 34.dp)
                            .clickable(role = Role.Button, onClick = onPrev)
                            .semantics { contentDescription = "Previous pinned message" },
                        contentAlignment = Alignment.Center,
                    ) {
                        Text("‹", style = MaterialTheme.typography.bodyLarge, color = Ppipac.muted)
                    }
                    Text(
                        text = "${index + 1}/$count",
                        style = MaterialTheme.typography.labelSmall,
                        color = Ppipac.muted,
                        textAlign = TextAlign.Center,
                        modifier = Modifier
                            .widthIn(min = 26.dp)
                            .semantics {
                                contentDescription = "Pinned message ${index + 1} of $count"
                            },
                    )
                    Box(
                        modifier = Modifier
                            .size(width = 26.dp, height = 34.dp)
                            .clickable(role = Role.Button, onClick = onNext)
                            .semantics { contentDescription = "Next pinned message" },
                        contentAlignment = Alignment.Center,
                    ) {
                        Text("›", style = MaterialTheme.typography.bodyLarge, color = Ppipac.muted)
                    }
                }
            }
            IconButton(onClick = onUnpin, modifier = Modifier.size(32.dp)) {
                Icon(
                    Icons.Filled.Close,
                    contentDescription = "Unpin pinned message",
                    tint = Ppipac.muted,
                    modifier = Modifier.size(16.dp),
                )
            }
        }
        HorizontalDivider(color = Ppipac.rule, thickness = 0.5.dp)
    }
}

/** Timed-pin picker: 24 hours, 7 days or 30 days. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PinDurationSheet(
    subtitle: String?,
    onClose: () -> Unit,
    onPick: (Int) -> Unit,
) {
    val sheetState = rememberModalBottomSheetState()
    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = sheetState,
        containerColor = Ppipac.surface,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp)
                .padding(bottom = 24.dp),
        ) {
            Column(
                modifier = Modifier.padding(top = 4.dp, bottom = 10.dp),
                verticalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                Text(
                    text = "Pin for how long?",
                    style = MaterialTheme.typography.headlineSmall,
                    color = Ppipac.text,
                )
                if (!subtitle.isNullOrBlank()) {
                    Text(
                        text = subtitle,
                        style = MaterialTheme.typography.bodySmall,
                        color = Ppipac.muted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            HorizontalDivider(color = Ppipac.rule)
            PIN_DURATION_OPTIONS.forEach { option ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable(role = Role.Button) {
                            onPick(option.seconds)
                            onClose()
                        }
                        .heightIn(min = 50.dp)
                        .padding(horizontal = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    PinGlyph(color = Ppipac.muted, size = 17.dp)
                    Text(
                        text = option.label,
                        style = MaterialTheme.typography.bodyLarge,
                        color = Ppipac.text,
                        modifier = Modifier.weight(1f),
                    )
                }
                HorizontalDivider(color = Ppipac.rule)
            }
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable(role = Role.Button, onClick = onClose)
                    .heightIn(min = 50.dp)
                    .padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = "Cancel",
                    style = MaterialTheme.typography.bodyLarge,
                    color = Ppipac.muted,
                )
            }
            Text(
                text = "The pin disappears when the time runs out.",
                style = MaterialTheme.typography.labelSmall,
                color = Ppipac.muted,
                modifier = Modifier.padding(top = 8.dp),
            )
        }
    }
}

/** The pin row of the message-actions sheet (the rest of the sheet is row 7). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MessagePinActionSheet(
    pinned: Boolean,
    pinAllowed: Boolean,
    onClose: () -> Unit,
    onTogglePin: () -> Unit,
) {
    val sheetState = rememberModalBottomSheetState()
    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = sheetState,
        containerColor = Ppipac.surface,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp)
                .padding(bottom = 24.dp),
        ) {
            if (pinAllowed || pinned) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable(role = Role.Button, onClick = onTogglePin)
                        .heightIn(min = 52.dp)
                        .padding(horizontal = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    PinGlyph(color = Ppipac.muted, size = 17.dp)
                    Text(
                        text = if (pinned) "Unpin" else "Pin to chat",
                        style = MaterialTheme.typography.bodyLarge,
                        color = Ppipac.text,
                    )
                }
                HorizontalDivider(color = Ppipac.rule)
            }
        }
    }
}
