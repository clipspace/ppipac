package dev.orbit.showcase.ui.components
import dev.orbit.showcase.ui.theme.rememberOrbitHaptics

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.material3.Text
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes

private val emojiSet = listOf(
    "😀", "😂", "🥹", "😍", "😎", "🤔", "🙌", "👏", "🔥", "❤️", "✨", "🎉",
    "😅", "😴", "🤯", "😢", "😮", "🙏", "👍", "👀", "☕", "🌊", "🏔️", "🌅",
    "📷", "🎧", "🚲", "🍕", "🥑", "🍰", "🌈", "⚡", "💬", "📍", "🎬", "📚",
)
private val stickerSet = listOf("🦊", "🐻", "🌿", "🌙", "⭐", "🍩", "🧋", "🚀", "🛰️", "🧭", "🎈", "🪴")
private val gifPhotos = listOf("reel_waves", "cafe", "reel_concert", "latte", "reel_falls", "valley")

/** Emoji / sticker / GIF picker body (place inside an OrbitSheet or panel). */
@Composable
fun OrbitStickerPicker(
    modifier: Modifier = Modifier,
    onEmoji: (String) -> Unit = {},
    onSticker: (String) -> Unit = {},
    onGif: (String) -> Unit = {},
) {
    val c = Orbit.colors
    var tab by remember { mutableStateOf(0) }
    val haptics = rememberOrbitHaptics()
    Column(modifier.fillMaxWidth()) {
        OrbitSegmented(options = listOf("Emoji", "Stickers", "GIF"), selectedIndex = tab, onSelect = { tab = it })
        Spacer(Modifier.height(8.dp))
        Column(Modifier.fillMaxWidth().heightIn(max = 300.dp).verticalScroll(rememberScrollState())) {
            when (tab) {
                0 -> FlowRowGrid(emojiSet, columns = 6) { emoji ->
                    Box(
                        Modifier.size(48.dp).clip(OrbitShapes.poll).clickable(role = Role.Button) {
                            haptics.tick()
                            onEmoji(emoji)
                        }.semantics { contentDescription = "Emoji $emoji" },
                        contentAlignment = Alignment.Center,
                    ) { Text(emoji, fontSize = 24.sp) }
                }
                1 -> FlowRowGrid(stickerSet, columns = 4) { sticker ->
                    Box(
                        Modifier.padding(4.dp).height(76.dp).fillMaxWidth().clip(OrbitShapes.media)
                            .background(c.surface2).clickable(role = Role.Button) {
                                haptics.tick()
                                onSticker(sticker)
                            }.semantics { contentDescription = "Sticker $sticker" },
                        contentAlignment = Alignment.Center,
                    ) { Text(sticker, fontSize = 34.sp) }
                }
                else -> Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    gifPhotos.chunked(2).forEach { row ->
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            row.forEach { photo ->
                                Box(
                                    Modifier.weight(1f).height(104.dp).clip(OrbitShapes.media)
                                        .clickable(role = Role.Button) {
                                            haptics.tick()
                                            onGif(photo)
                                        }.semantics { contentDescription = "GIF preview" },
                                ) {
                                    OrbitImage(photo, null, Modifier.fillMaxSize(), shape = OrbitShapes.media)
                                    Box(
                                        Modifier.align(Alignment.BottomStart).padding(6.dp).clip(OrbitShapes.small)
                                            .background(Color(0x990A0B0D)).padding(horizontal = 6.dp, vertical = 2.dp),
                                    ) { OrbitText("GIF", style = Orbit.type.captionBold, color = Color.White) }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun <T> FlowRowGrid(items: List<T>, columns: Int, item: @Composable (T) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        items.chunked(columns).forEach { row ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                row.forEach { value ->
                    Box(Modifier.weight(1f), contentAlignment = Alignment.Center) { item(value) }
                }
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}
