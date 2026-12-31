package dev.orbit.showcase.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes

/**
 * Album grid with multi-select (check badges + order numbers) and an optional
 * select-all header. Tiles are 1:1 r12 with no card chrome.
 */
@Composable
fun OrbitGalleryGrid(
    photos: List<String>,
    modifier: Modifier = Modifier,
    selected: List<String> = emptyList(),
    onToggle: ((String) -> Unit)? = null,
    columns: Int = 3,
    onOpen: ((List<String>, Int) -> Unit)? = null,
    onSelectAll: (() -> Unit)? = null,
    onClearSelection: (() -> Unit)? = null,
    filter: String = "Original",
    headerLabel: String? = null,
    gap: Dp = 4.dp,
) {
    val c = Orbit.colors
    Column(modifier.fillMaxWidth()) {
        if (onSelectAll != null || headerLabel != null) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OrbitText(
                    headerLabel ?: if (selected.isEmpty()) "${photos.size} photos" else "${selected.size} selected",
                    style = Orbit.type.tabular(Orbit.type.caption),
                    color = if (selected.isEmpty()) c.text3 else c.cobaltText,
                    modifier = Modifier.weight(1f),
                )
                if (selected.isNotEmpty() && onClearSelection != null) {
                    OrbitButton("Clear", onClick = onClearSelection, kind = ButtonKind.TEXT, fillWidth = false)
                }
                if (onSelectAll != null) {
                    OrbitButton(
                        if (selected.size >= photos.size && photos.isNotEmpty()) "Deselect all" else "Select all",
                        onClick = onSelectAll,
                        kind = ButtonKind.TEXT,
                        fillWidth = false,
                    )
                }
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(gap)) {
            photos.chunked(columns).forEachIndexed { rowIndex, rowPhotos ->
                Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                    rowPhotos.forEachIndexed { colIndex, photo ->
                        val index = rowIndex * columns + colIndex
                        val selectedIndex = selected.indexOf(photo)
                        val isSelected = selectedIndex >= 0
                        Box(
                            Modifier
                                .weight(1f)
                                .aspectRatio(1f)
                                .clip(OrbitShapes.poll)
                                .then(
                                    if (isSelected) Modifier.border(2.dp, c.cobalt, OrbitShapes.poll) else Modifier,
                                )
                                .clickable(role = Role.Button) {
                                    if (onToggle != null) onToggle(photo) else onOpen?.invoke(photos, index)
                                }
                                .semantics { contentDescription = "Photo ${index + 1}${if (isSelected) ", selected" else ""}" },
                        ) {
                            OrbitImage(photo, null, Modifier.fillMaxSize(), shape = OrbitShapes.poll, filter = filter)
                            if (onToggle != null) {
                                Box(
                                    Modifier
                                        .align(Alignment.TopEnd)
                                        .padding(5.dp)
                                        .size(22.dp)
                                        .clip(CircleShape)
                                        .background(if (isSelected) c.cobalt else Color(0x660A0B0D))
                                        .border(1.5.dp, if (isSelected) c.cobalt else Color.White, CircleShape),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    if (isSelected) {
                                        if (selected.size > 1) {
                                            OrbitText("${selectedIndex + 1}", style = Orbit.type.captionBold, color = c.onCobalt)
                                        } else {
                                            OrbitIcon(Glyph.Check, null, size = 13.dp, tint = c.onCobalt)
                                        }
                                    }
                                }
                            }
                        }
                    }
                    repeat(columns - rowPhotos.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}
