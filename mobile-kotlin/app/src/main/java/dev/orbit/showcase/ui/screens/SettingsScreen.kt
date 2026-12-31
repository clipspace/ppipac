@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)

package dev.orbit.showcase.ui.screens
import dev.orbit.showcase.ui.components.OrbitSheet

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.foundation.LocalIndication
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.data.BubbleDensity
import dev.orbit.showcase.data.DataState
import dev.orbit.showcase.data.OrbitApi
import dev.orbit.showcase.data.OrbitLogic
import dev.orbit.showcase.data.ThemeMode
import dev.orbit.showcase.ui.OrbitStore
import dev.orbit.showcase.ui.Route
import dev.orbit.showcase.ui.components.ButtonKind
import dev.orbit.showcase.ui.components.OfflineBanner
import dev.orbit.showcase.ui.components.OrbitButton
import dev.orbit.showcase.ui.components.OrbitDialog
import dev.orbit.showcase.ui.components.OrbitIconButton
import dev.orbit.showcase.ui.components.OrbitKeyValue
import dev.orbit.showcase.ui.components.OrbitSegmented
import dev.orbit.showcase.ui.components.OrbitSpinner
import dev.orbit.showcase.ui.components.OrbitText
import dev.orbit.showcase.ui.components.OrbitToggle
import dev.orbit.showcase.ui.components.SettingsGroup
import dev.orbit.showcase.ui.components.SettingsRow
import dev.orbit.showcase.ui.components.TopBarTitle
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes
import dev.orbit.showcase.ui.theme.rememberOrbitHaptics
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val settingSections = listOf(
    "Account", "Appearance", "Notifications", "Chats & media", "Privacy & security", "Saved", "Storage", "Server", "About",
)

@Composable
fun SettingsScreen(store: OrbitStore, expanded: Boolean = false) {
    val c = Orbit.colors
    val haptics = rememberOrbitHaptics()
    val scope = rememberCoroutineScope()
    val listState = rememberLazyListState()
    var confirmSignOut by remember { mutableStateOf(false) }
    var testingServer by remember { mutableStateOf(false) }
    var serverStatus by remember { mutableStateOf("Connected") }
    var cacheCleared by remember { mutableStateOf(false) }
    var backingUp by remember { mutableStateOf(false) }
    var backedUpAt by remember { mutableStateOf<String?>(null) }
    var showShortcuts by remember { mutableStateOf(false) }
    val reduced = Orbit.reducedMotion

    Box(Modifier.fillMaxSize().background(c.bg)) {
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            Row(
                Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OrbitIconButton(Glyph.Back, "Back", onClick = { store.pop() })
                TopBarTitle("Settings", Modifier.padding(start = 4.dp))
            }
            if (store.dataState == DataState.OFFLINE) {
                OfflineBanner(onRetry = { store.dataState = DataState.READY }, text = "Server unreachable. Showing saved settings.")
            }
            Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.Center) {
                if (expanded) {
                    Column(
                        Modifier
                            .width(220.dp)
                            .fillMaxHeight()
                            .padding(start = 16.dp, top = 8.dp),
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        settingSections.forEachIndexed { index, title ->
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .heightIn(min = 48.dp)
                                    .background(c.surface, OrbitShapes.control)
                                    .clickable(role = Role.Button) {
                                        haptics.tick()
                                        scope.launch { listState.animateScrollToItem(index) }
                                    }
                                    .padding(horizontal = 14.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                OrbitText(title, style = Orbit.type.bodyMedium, color = c.text, maxLines = 1)
                            }
                        }
                    }
                }
                LazyColumn(
                    state = listState,
                    modifier = Modifier.weight(1f, fill = !expanded).widthIn(max = 680.dp).fillMaxHeight(),
                    contentPadding = PaddingValues(top = 8.dp, bottom = 32.dp),
                ) {
                    item(key = "account") {
                        SettingsGroup("Account") {
                            SettingsRow(Glyph.You, "Name", value = store.me.name)
                            SettingsRow(Glyph.Globe, "Handle", value = store.me.handle)
                            SettingsRow(Glyph.Doc, "Email", value = "adam@orbit.app")
                        }
                    }
                    item(key = "appearance") {
                        SettingsGroup("Appearance") {
                            Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
                                OrbitText("Theme", style = Orbit.type.label, color = c.text)
                                Spacer(Modifier.height(8.dp))
                                OrbitSegmented(
                                    options = listOf("System", "Light", "Dark"),
                                    selectedIndex = when (store.themeMode) {
                                        ThemeMode.SYSTEM -> 0
                                        ThemeMode.LIGHT -> 1
                                        ThemeMode.DARK -> 2
                                    },
                                    onSelect = { index ->
                                        store.themeMode = when (index) { 0 -> ThemeMode.SYSTEM; 1 -> ThemeMode.LIGHT; else -> ThemeMode.DARK }
                                        store.showSnackbar("Appearance updated.")
                                    },
                                )
                                Spacer(Modifier.height(16.dp))
                                OrbitText("Bubble density", style = Orbit.type.label, color = c.text)
                                Spacer(Modifier.height(8.dp))
                                OrbitSegmented(
                                    options = listOf("Comfortable", "Compact"),
                                    selectedIndex = if (store.bubbleDensity == BubbleDensity.COMPACT) 1 else 0,
                                    onSelect = { index ->
                                        store.bubbleDensity = if (index == 1) BubbleDensity.COMPACT else BubbleDensity.COMFORTABLE
                                        haptics.tick()
                                    },
                                )
                                Spacer(Modifier.height(12.dp))
                                OrbitText(
                                    if (reduced) "Reduced motion is on. Animations are replaced with short fades or jump cuts."
                                    else "Reduce motion turns animations into short fades and plain text typing.",
                                    style = Orbit.type.caption, color = c.text3,
                                )
                            }
                            SettingsRow(
                                Glyph.Clock, "Reduce motion",
                                value = if (store.reducedMotionSetting) "On" else "Off",
                                trailing = {
                                    OrbitToggle(
                                        checked = store.reducedMotionSetting,
                                        onCheckedChange = { store.reducedMotionSetting = it; haptics.tick() },
                                    )
                                },
                            )
                        }
                    }
                    item(key = "notifications") {
                        SettingsGroup("Notifications") {
                            SettingsToggleRow(store, "notifications", Glyph.Bell, "Push notifications")
                            SettingsToggleRow(store, "sounds", Glyph.Voice, "Sounds", divider = true)
                            SettingsToggleRow(store, "previews", Glyph.Eye, "Message previews", divider = true)
                        }
                    }
                    item(key = "chats") {
                        SettingsGroup("Chats & media") {
                            SettingsToggleRow(store, "autoDownload", Glyph.Image, "Auto-download photos")
                            SettingsToggleRow(store, "saveGallery", Glyph.ArrowDown, "Save to gallery", divider = true)
                            SettingsRow(
                                glyph = Glyph.Globe,
                                label = "Data saver",
                                value = if (store.dataSaver) "On" else "Off",
                                onClick = { haptics.tick(); store.toggleDataSaver() },
                                trailing = {
                                    OrbitToggle(checked = store.dataSaver, onCheckedChange = { haptics.tick(); store.toggleDataSaver() })
                                },
                            )
                            Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
                                OrbitText(
                                    "Turns off reel autoplay and preload, loads low-resolution thumbnails, pauses decorative motion and requests smaller API pages. Android system Data Saver is detected automatically.",
                                    style = Orbit.type.caption, color = c.text3,
                                )
                            }
                        }
                    }
                    item(key = "privacy") {
                        SettingsGroup("Privacy & security") {
                            SettingsRow(
                                Glyph.Lock, "Blocked accounts", value = "None",
                                onClick = { store.showSnackbar("No blocked accounts.") },
                                showDivider = true,
                            )
                            SettingsToggleRow(store, "readReceipts", Glyph.CheckDouble, "Read receipts")
                        }
                    }
                    item(key = "saved") {
                        SettingsGroup("Saved") {
                            SettingsRow(
                                Glyph.Bookmark, "Saved posts and reels",
                                value = "${store.savedPosts().size + store.savedReels().size} items",
                                onClick = { store.push(Route.Saved) },
                            )
                        }
                    }
                    item(key = "data_backup") {
                        SettingsGroup("Data & backup") {
                            Row(
                                Modifier.fillMaxWidth().heightIn(min = 56.dp)
                                    .clickable(enabled = !backingUp, role = Role.Button) {
                                        if (!backingUp) {
                                            backingUp = true
                                            scope.launch {
                                                delay(if (reduced) 0 else 800)
                                                backingUp = false
                                                backedUpAt = "Just now"
                                                store.showSnackbar("Backed up just now.")
                                            }
                                        }
                                    }.padding(horizontal = 16.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                OrbitIcon(Glyph.Refresh, null, size = 22.dp, tint = c.text2)
                                Spacer(Modifier.width(12.dp))
                                Column(Modifier.weight(1f)) {
                                    OrbitText("Back up now", style = Orbit.type.label, color = c.text)
                                    OrbitText("Chats, media and profile to your server", style = Orbit.type.caption, color = c.text3)
                                }
                                if (backingUp) OrbitSpinner(size = 16.dp, color = c.cobaltText)
                                else OrbitText(backedUpAt ?: "Never", style = Orbit.type.bodySm, color = c.text2)
                            }
                            SettingsRow(
                                Glyph.Doc, "Export chats", value = "JSON",
                                onClick = { store.showSnackbar("Export prepared (mock).") },
                                showDivider = true,
                            )
                        }
                    }
                    item(key = "storage") {
                        SettingsGroup("Storage") {
                            SettingsRow(Glyph.Doc, "Cache size", value = if (cacheCleared) "0 MB" else "48 MB")
                            SettingsRow(
                                Glyph.Trash, "Clear cache",
                                modifier = Modifier.clickable(role = Role.Button) {
                                    cacheCleared = true
                                    haptics.confirm()
                                    store.showSnackbar("Cache cleared.")
                                },
                            )
                        }
                    }
                    item(key = "server") {
                        SettingsGroup("Server") {
                            SettingsRow(Glyph.Globe, "Server URL", value = OrbitApi.BASE_URL.removePrefix("http://"))
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .heightIn(min = 56.dp)
                                    .clickable(role = Role.Button) {
                                        if (!testingServer) {
                                            testingServer = true
                                            scope.launch {
                                                delay(if (reduced) 0 else 700)
                                                testingServer = false
                                                serverStatus = if (store.dataState == DataState.OFFLINE) "Unreachable" else "Connected"
                                                store.showSnackbar(if (store.dataState == DataState.OFFLINE) "Can't reach your server." else "Server is reachable.")
                                            }
                                        }
                                    }
                                    .padding(horizontal = 16.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                OrbitIcon(Glyph.Refresh, null, size = 22.dp, tint = c.text2)
                                Spacer(Modifier.width(12.dp))
                                Column(Modifier.weight(1f)) {
                                    OrbitText("Connection", style = Orbit.type.label, color = c.text)
                                    OrbitText("Demo mode uses the local mock adapter.", style = Orbit.type.caption, color = c.text3)
                                }
                                if (testingServer) {
                                    OrbitSpinner(size = 16.dp, color = c.cobaltText)
                                    Spacer(Modifier.width(8.dp))
                                } else {
                                    OrbitText(
                                        serverStatus,
                                        style = Orbit.type.bodySm,
                                        color = if (serverStatus == "Connected") c.emerald else c.danger,
                                    )
                                }
                            }
                        }
                    }
                    item(key = "catalog") {
                        SettingsGroup("Developer") {
                            SettingsRow(
                                Glyph.Clock, "Keyboard shortcuts",
                                value = "View",
                                onClick = { showShortcuts = true },
                                showDivider = true,
                            )
                            SettingsRow(
                                Glyph.Doc, "Component catalog",
                                value = "Orbit UI kit",
                                onClick = { store.push(Route.Catalog) },
                                showDivider = true,
                            )
                            SettingsRow(
                                Glyph.Settings, "Developer states",
                                value = "Loading, empty, error, offline",
                                onClick = { store.showDevPanel = true },
                            )
                        }
                        Spacer(Modifier.height(4.dp))
                    }
                    item(key = "about") {
                        SettingsGroup("About") {
                            val interaction = remember { MutableInteractionSource() }
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .heightIn(min = 56.dp)
                                    .combinedClickable(
                                        interactionSource = interaction,
                                        indication = LocalIndication.current,
                                        role = Role.Button,
                                        onLongClickLabel = "Open developer states",
                                        onLongClick = {
                                            haptics.medium()
                                            store.showDevPanel = true
                                        },
                                        onClick = { store.showSnackbar("Orbit showcase, long-press to open developer states.") },
                                    )
                                    .padding(horizontal = 16.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                OrbitIcon(Glyph.Info, null, size = 22.dp, tint = c.text2)
                                Spacer(Modifier.width(12.dp))
                                Column(Modifier.weight(1f)) {
                                    OrbitText("Version", style = Orbit.type.label, color = c.text)
                                    OrbitText("Orbit showcase 0.2.0, long-press for developer states", style = Orbit.type.caption, color = c.text3)
                                }
                                OrbitText("0.2.0", style = Orbit.type.tabular(Orbit.type.bodySm), color = c.text2)
                            }
                        }
                    }
                    item(key = "signout") {
                        Spacer(Modifier.height(16.dp))
                        SettingsGroup {
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .heightIn(min = 56.dp)
                                    .clickable(role = Role.Button) { confirmSignOut = true }
                                    .padding(horizontal = 16.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                OrbitIcon(Glyph.Logout, null, size = 22.dp, tint = c.danger)
                                Spacer(Modifier.width(12.dp))
                                OrbitText("Sign out", style = Orbit.type.label, color = c.danger)
                            }
                        }
                    }
                    item(key = "footer") {
                        OrbitText(
                            "Orbit is a placeholder brand. Demo data stays on this device.",
                            style = Orbit.type.caption,
                            color = c.text3,
                            textAlign = TextAlign.Center,
                            modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 20.dp),
                        )
                    }
                }
            }
        }

        if (showShortcuts) {
            OrbitSheet(onDismiss = { showShortcuts = false }) {
                Column(Modifier.padding(horizontal = 20.dp)) {
                    OrbitText("Keyboard shortcuts", style = Orbit.type.title, color = c.text)
                    Spacer(Modifier.height(4.dp))
                    OrbitText("For tablets and desktop keyboards paired with Orbit. Mobile uses the same actions through touch.", style = Orbit.type.bodySm, color = c.text2)
                    Spacer(Modifier.height(8.dp))
                    listOf(
                        "Enter" to "Send message (Shift+Enter adds a new line)",
                        "/" to "Focus search in Inbox or Home",
                        "Esc" to "Close sheet, lightbox or call",
                        "R" to "Reply to focused message",
                        "E" to "Open reaction tray",
                        "Space" to "Pause or play reels and stories",
                        "Left / Right" to "Move between stories or carousel photos",
                        "Up / Down" to "Previous or next reel",
                    ).forEach { (key, action) -> OrbitKeyValue(key, action) }
                    Spacer(Modifier.height(8.dp))
                    OrbitButton("Done", onClick = { showShortcuts = false }, kind = ButtonKind.SECONDARY)
                }
            }
        }
        if (confirmSignOut) {
            OrbitDialog(
                title = "Sign out?",
                body = "You'll return to the welcome screen. Demo chats stay on this device.",
                confirmLabel = "Sign out",
                onConfirm = {
                    confirmSignOut = false
                    store.signOut()
                },
                onDismiss = { confirmSignOut = false },
                destructive = true,
            )
        }
    }
}

@Composable
private fun SettingsToggleRow(
    store: OrbitStore,
    key: String,
    glyph: Glyph,
    label: String,
    divider: Boolean = false,
) {
    val haptics = rememberOrbitHaptics()
    val checked = store.settings[key] ?: false
    SettingsRow(
        glyph = glyph,
        label = label,
        showDivider = divider,
        onClick = {
            haptics.tick()
            store.toggleSetting(key)
        },
        trailing = {
            OrbitToggle(
                checked = checked,
                onCheckedChange = { haptics.tick(); store.toggleSetting(key) },
            )
        },
    )
}
