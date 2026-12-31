package dev.orbit.showcase.ui

import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.data.ThemeMode
import dev.orbit.showcase.ui.components.GlassDock
import dev.orbit.showcase.ui.components.NavRail
import dev.orbit.showcase.ui.components.OrbitPermissionOverlay
import dev.orbit.showcase.ui.components.OrbitSnackbarHost
import dev.orbit.showcase.ui.components.OrbitTab
import dev.orbit.showcase.ui.screens.AuthScreen
import dev.orbit.showcase.ui.screens.CallLogScreen
import dev.orbit.showcase.ui.screens.CallScreen
import dev.orbit.showcase.ui.screens.ComponentCatalogScreen
import dev.orbit.showcase.ui.screens.ConversationScreen
import dev.orbit.showcase.ui.screens.CreateSheetHost
import dev.orbit.showcase.ui.screens.DevPanelOverlay
import dev.orbit.showcase.ui.screens.EmptyConversationPane
import dev.orbit.showcase.ui.screens.ExploreScreen
import dev.orbit.showcase.ui.screens.HomeScreen
import dev.orbit.showcase.ui.screens.InboxScreen
import dev.orbit.showcase.ui.screens.InterestsScreen
import dev.orbit.showcase.ui.screens.LightboxScreen
import dev.orbit.showcase.ui.screens.NewChatScreen
import dev.orbit.showcase.ui.screens.OnboardingScreen
import dev.orbit.showcase.ui.screens.ProfileScreen
import dev.orbit.showcase.ui.screens.ReelsScreen
import dev.orbit.showcase.ui.screens.SavedScreen
import dev.orbit.showcase.ui.screens.SearchScreen
import dev.orbit.showcase.ui.screens.SettingsScreen
import dev.orbit.showcase.ui.screens.StoryViewerScreen
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitTheme
import dev.orbit.showcase.ui.theme.rememberOrbitHaptics
import dev.orbit.showcase.ui.theme.rememberSystemReducedMotion
import dev.orbit.showcase.ui.theme.rememberSystemDataSaver
import dev.orbit.showcase.data.OrbitPerf
import dev.orbit.showcase.ui.theme.resolveDark
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch

@Composable
fun OrbitApp() {
    val context = LocalContext.current
    val prefs = remember { context.getSharedPreferences("orbit_prefs", Context.MODE_PRIVATE) }
    val initialTheme = remember {
        runCatching { ThemeMode.valueOf(prefs.getString("theme", ThemeMode.SYSTEM.name) ?: ThemeMode.SYSTEM.name) }
            .getOrDefault(ThemeMode.SYSTEM)
    }
    val scope = rememberCoroutineScope()
    val store = remember { OrbitStore(scope, initialTheme = initialTheme) }
    val systemDark = isSystemInDarkTheme()
    val systemReduced = rememberSystemReducedMotion()
    val systemDataSaver = rememberSystemDataSaver()
    val dark = resolveDark(store.themeMode, systemDark)
    val reduced = systemReduced || store.devReducedMotion || store.reducedMotionSetting
    val dataSaver = OrbitPerf.effectiveDataSaver(store.dataSaver, systemDataSaver)

    LaunchedEffect(store.themeMode) {
        prefs.edit().putString("theme", store.themeMode.name).apply()
    }

    OrbitTheme(darkTheme = dark, reducedMotion = reduced, dataSaver = dataSaver) {
        OrbitRoot(store)
    }
}

private fun routeDepth(route: Route): Int = when (route) {
    Route.Onboarding, Route.SignIn, Route.SignUp, Route.Interests, Route.Shell -> 0
    is Route.Chat, Route.Settings, Route.Search, Route.NewChat, Route.Saved, Route.CallLog, Route.Catalog, Route.Explore, is Route.UserProfile -> 1
    is Route.Story, is Route.ReelsAt, is Route.Lightbox, is Route.ActiveCall -> 2
}

@Composable
private fun OrbitRoot(store: OrbitStore) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion

    // Snackbar auto-dismiss after 4s
    LaunchedEffect(store.snackbar?.id) {
        val id = store.snackbar?.id ?: return@LaunchedEffect
        delay(4000)
        store.dismissSnackbar(id)
    }

    BackHandler(enabled = store.primer != null) { store.dismissPrimer() }
    BackHandler(enabled = store.showDevPanel) { store.showDevPanel = false }
    BackHandler(enabled = !store.showDevPanel && store.createSheetOpen) {
        store.createSheetOpen = false
        store.createPreset = null
    }
    val canHandleBack = store.route != Route.Onboarding &&
        (store.route != Route.Shell || store.tab != OrbitTab.HOME) &&
        store.primer == null && !store.showDevPanel && !store.createSheetOpen
    BackHandler(enabled = canHandleBack) {
        when {
            store.route == Route.Shell -> store.selectTab(OrbitTab.HOME)
            store.route is Route.ActiveCall -> store.endCall()
            store.route is Route.SignIn || store.route is Route.SignUp -> store.resetTo(Route.Onboarding)
            else -> store.pop()
        }
    }

    BoxWithConstraints(Modifier.fillMaxSize().background(c.bg)) {
        val maxWidth = maxWidth
        val isMedium = maxWidth >= 600.dp
        val isExpanded = maxWidth >= 1024.dp

        AnimatedContent(
            targetState = store.route,
            transitionSpec = {
                val fromDepth = routeDepth(initialState)
                val toDepth = routeDepth(targetState)
                when {
                    reduced -> fadeIn(tween(0)) togetherWith fadeOut(tween(0))
                    toDepth > fromDepth -> (slideInHorizontally(tween(320)) { it } + fadeIn(tween(220))) togetherWith
                        (slideOutHorizontally(tween(320)) { -it / 4 } + fadeOut(tween(220)))
                    toDepth < fromDepth -> (slideInHorizontally(tween(320)) { -it / 4 } + fadeIn(tween(220))) togetherWith
                        (slideOutHorizontally(tween(320)) { it } + fadeOut(tween(220)))
                    else -> fadeIn(tween(180)) togetherWith fadeOut(tween(120))
                }
            },
            label = "orbitRoute",
            modifier = Modifier.fillMaxSize(),
        ) { route ->
            when (route) {
                Route.Onboarding -> OnboardingScreen(store)
                Route.SignIn -> AuthScreen(store, signUp = false)
                Route.SignUp -> AuthScreen(store, signUp = true)
                Route.Interests -> InterestsScreen(store)
                Route.Shell -> ShellContent(store, isMedium = isMedium, isExpanded = isExpanded)
                is Route.Chat -> ConversationScreen(store, route.chatId, paneMode = false)
                is Route.Story -> StoryViewerScreen(store, route.storyId)
                is Route.ReelsAt -> ReelsScreen(store, initialReelId = route.reelId, fromChat = route.fromChat, expanded = isExpanded)
                is Route.Lightbox -> LightboxScreen(store, route.photos, route.index)
                Route.Settings -> SettingsScreen(store, expanded = isExpanded)
                Route.Search -> SearchScreen(store)
                Route.NewChat -> NewChatScreen(store)
                Route.Saved -> SavedScreen(store)
                Route.CallLog -> CallLogScreen(store)
                Route.Catalog -> ComponentCatalogScreen(store)
                Route.Explore -> ExploreScreen(store)
                is Route.ActiveCall -> CallScreen(store)
                is Route.UserProfile -> ProfileScreen(store, userId = route.userId, expanded = isExpanded, bottomPad = 24.dp)
            }
        }

        // Snackbar above dock / composer
        val snackBottom = if (store.route == Route.Shell && !isMedium && store.tab != OrbitTab.REELS) 84.dp else 16.dp
        OrbitSnackbarHost(
            snackbar = store.snackbar,
            onDismiss = { store.dismissSnackbar() },
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .navigationBarsPadding()
                .padding(bottom = snackBottom),
        )

        if (store.createSheetOpen) {
            CreateSheetHost(store)
        }
        if (store.showDevPanel) {
            DevPanelOverlay(store, onClose = { store.showDevPanel = false })
        }
        store.primer?.let { primer ->
            OrbitPermissionOverlay(
                type = primer.key,
                onAllow = { store.allowPrimer() },
                onDismiss = { store.dismissPrimer() },
            )
        }
    }
}

private val shellPages = listOf(OrbitTab.HOME, OrbitTab.CHATS, OrbitTab.REELS, OrbitTab.YOU)

@Composable
private fun ShellContent(store: OrbitStore, isMedium: Boolean, isExpanded: Boolean) {
    val c = Orbit.colors
    val haptics = rememberOrbitHaptics()
    val scope = rememberCoroutineScope()

    if (isMedium) {
        Row(Modifier.fillMaxSize().background(c.bg)) {
            NavRail(
                selected = store.tab,
                unreadTotal = store.unreadTotal,
                onSelect = { store.selectTab(it) },
                onCreate = {
                    store.createPreset = null
                    store.createSheetOpen = true
                },
                onSettings = { store.push(Route.Settings) },
            )
            Box(Modifier.weight(1f).fillMaxHeight()) {
                when (store.tab) {
                    OrbitTab.HOME -> HomeScreen(store, expanded = isExpanded, bottomPad = 24.dp)
                    OrbitTab.CHATS -> Row(Modifier.fillMaxSize()) {
                        InboxScreen(
                            store = store,
                            split = true,
                            bottomPad = 0.dp,
                            modifier = Modifier.width(if (isExpanded) 380.dp else 340.dp),
                        )
                        dev.orbit.showcase.ui.components.VerticalRule()
                        Box(Modifier.weight(1f).fillMaxHeight()) {
                            val selected = store.selectedChatId
                            if (selected != null && store.chat(selected) != null) {
                                ConversationScreen(store, selected, paneMode = true)
                            } else {
                                EmptyConversationPane(store)
                            }
                        }
                    }
                    OrbitTab.REELS -> ReelsScreen(store, expanded = isExpanded)
                    OrbitTab.YOU -> ProfileScreen(store, userId = null, expanded = isExpanded, bottomPad = 24.dp)
                }
            }
        }
    } else {
        Box(Modifier.fillMaxSize().background(c.bg)) {
            val initialPage = shellPages.indexOf(store.tab).coerceAtLeast(0)
            val pagerState = rememberPagerState(initialPage = initialPage, pageCount = { shellPages.size })

            LaunchedEffect(store.tab) {
                val target = shellPages.indexOf(store.tab)
                if (target >= 0 && pagerState.currentPage != target) {
                    pagerState.animateScrollToPage(target)
                }
            }
            LaunchedEffect(pagerState) {
                snapshotFlow { pagerState.settledPage }.distinctUntilChanged().collect { page ->
                    if (page in shellPages.indices && shellPages[page] != store.tab) {
                        store.selectTab(shellPages[page])
                    }
                }
            }

            HorizontalPager(
                state = pagerState,
                modifier = Modifier.fillMaxSize(),
                beyondViewportPageCount = 1,
                pageSpacing = 0.dp,
            ) { page ->
                when (shellPages[page]) {
                    OrbitTab.HOME -> HomeScreen(store, expanded = false, bottomPad = 104.dp)
                    OrbitTab.CHATS -> InboxScreen(store, split = false, bottomPad = 104.dp)
                    OrbitTab.REELS -> ReelsScreen(store, expanded = false)
                    OrbitTab.YOU -> ProfileScreen(store, userId = null, expanded = false, bottomPad = 104.dp)
                }
            }

            // Floating glass dock over content, hidden on fullscreen Reels
            if (store.tab != OrbitTab.REELS) {
                GlassDock(
                    selected = store.tab,
                    unreadTotal = store.unreadTotal,
                    onSelect = { tab ->
                        if (tab != store.tab) {
                            scope.launch {
                                val index = shellPages.indexOf(tab)
                                if (index >= 0) pagerState.animateScrollToPage(index)
                            }
                        }
                        store.selectTab(tab)
                    },
                    onCreate = {
                        store.createPreset = null
                        store.createSheetOpen = true
                    },
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .navigationBarsPadding()
                        .padding(start = 12.dp, end = 12.dp, bottom = 12.dp),
                )
            }
        }
    }
}
