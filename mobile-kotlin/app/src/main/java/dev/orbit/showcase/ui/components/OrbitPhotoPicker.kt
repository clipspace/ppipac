package dev.orbit.showcase.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes

/**
 * Multi-photo picker with preview strip (reorder / remove), filter chips and
 * a max selection count. Used by the create-post editor and gallery flows.
 */
@Composable
fun OrbitPhotoPicker(
    options: List<String>,
    selected: List<String>,
    onSelectedChange: (List<String>) -> Unit,
    modifier: Modifier = Modifier,
    filter: String = "Original",
    onFilterChange: (String) -> Unit = {},
    maxSelection: Int = 4,
    showFilters: Boolean = true,
    photoHeight: Int = 96,
) {
    val c = Orbit.colors
    Column(modifier.fillMaxWidth()) {
        OrbitText(
            if (selected.isEmpty()) "Pick up to $maxSelection photos" else "${selected.size} of $maxSelection selected",
            style = Orbit.type.metaMedium, color = c.text3,
        )
        Spacer(Modifier.height(6.dp))
        OrbitGalleryGrid(
            photos = options,
            columns = 3,
            selected = selected,
            onToggle = { photo ->
                onSelectedChange(
                    if (photo in selected) selected - photo
                    else if (selected.size < maxSelection) selected + photo else selected,
                )
            },
            filter = filter,
        )
        if (selected.isNotEmpty()) {
            Spacer(Modifier.height(10.dp))
            OrbitText("Preview strip", style = Orbit.type.metaMedium, color = c.text3)
            Spacer(Modifier.height(6.dp))
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                itemsIndexed(selected, key = { _, photo -> photo }) { index, photo ->
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Box(Modifier.width(144.dp).height(photoHeight.dp).clip(OrbitShapes.media)) {
                            OrbitImage(photo, "Selected photo ${index + 1}", Modifier.fillMaxSize(), shape = OrbitShapes.media, filter = filter)
                            Row(
                                Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(c.scrim.copy(alpha = 0.45f)),
                                horizontalArrangement = Arrangement.SpaceEvenly,
                            ) {
                                OrbitIconButton(
                                    Glyph.Back, "Move earlier",
                                    onClick = {
                                        if (index > 0) {
                                            val list = selected.toMutableList()
                                            val prev = list[index - 1]
                                            list[index - 1] = photo
                                            list[index] = prev
                                            onSelectedChange(list)
                                        }
                                    },
                                    iconSize = 18.dp, tint = androidx.compose.ui.graphics.Color.White, size = 48.dp,
                                    enabled = index > 0,
                                )
                                OrbitIconButton(
                                    Glyph.ChevronRight, "Move later",
                                    onClick = {
                                        if (index < selected.lastIndex) {
                                            val list = selected.toMutableList()
                                            val next = list[index + 1]
                                            list[index + 1] = photo
                                            list[index] = next
                                            onSelectedChange(list)
                                        }
                                    },
                                    iconSize = 18.dp, tint = androidx.compose.ui.graphics.Color.White, size = 48.dp,
                                    enabled = index < selected.lastIndex,
                                )
                                OrbitIconButton(
                                    Glyph.Close, "Remove photo ${index + 1}",
                                    onClick = { onSelectedChange(selected - photo) },
                                    iconSize = 18.dp, tint = androidx.compose.ui.graphics.Color.White, size = 48.dp,
                                )
                            }
                        }
                        Spacer(Modifier.height(4.dp))
                        OrbitText(
                            when (index) { 0 -> "Cover"; 1 -> "Second"; 2 -> "Third"; else -> "Fourth" },
                            style = Orbit.type.caption, color = c.text2,
                        )
                    }
                }
            }
        }
        if (showFilters) {
            Spacer(Modifier.height(10.dp))
            OrbitText("Filter", style = Orbit.type.metaMedium, color = c.text3)
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                OrbitPhotoFilters.forEach { name ->
                    OrbitChip(
                        text = name,
                        selected = filter == name,
                        glyph = if (filter == name) Glyph.Check else null,
                        onClick = { onFilterChange(name) },
                    )
                }
            }
        }
    }
}
