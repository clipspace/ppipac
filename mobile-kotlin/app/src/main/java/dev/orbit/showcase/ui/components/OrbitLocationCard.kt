package dev.orbit.showcase.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.data.LocationData
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes

/**
 * Location bubble card: map placeholder with pin + road lines, place name, address,
 * and live-location indicator. Pure stateless; the host handles map opening.
 */
@Composable
fun OrbitLocationCard(
    location: LocationData,
    modifier: Modifier = Modifier,
    onOpenMap: (() -> Unit)? = null,
    onToggleLive: (() -> Unit)? = null,
    darkOnLight: Boolean = false,
) {
    val c = Orbit.colors
    val mapBg = if (darkOnLight) Color(0xFFDDE6DD) else c.surface3
    val road = if (darkOnLight) Color(0xFFF5F6F8) else c.surface
    val water = if (darkOnLight) Color(0xFFB9D4E8) else c.cobaltTint
    Column(
        modifier
            .widthIn(max = 300.dp)
            .fillMaxWidth()
            .clip(OrbitShapes.media)
            .background(if (darkOnLight) Color.White else c.surface2)
            .clickable(enabled = onOpenMap != null, role = Role.Button, onClickLabel = "Open location", onClick = { onOpenMap?.invoke() })
            .semantics { contentDescription = "Location: ${location.name}, ${location.address}${if (location.live) ", live" else ""}" },
    ) {
        Box(Modifier.fillMaxWidth().height(132.dp).background(mapBg)) {
            Canvas(Modifier.fillMaxSize()) {
                val w = size.width
                val h = size.height
                // Water corner
                drawCircle(water, radius = w * 0.35f, center = Offset(w * 0.95f, h * 0.1f))
                // Roads
                val p1 = Path().apply { moveTo(0f, h * 0.72f); cubicTo(w * 0.3f, h * 0.6f, w * 0.55f, h * 0.85f, w, h * 0.5f) }
                val p2 = Path().apply { moveTo(w * 0.25f, 0f); cubicTo(w * 0.35f, h * 0.4f, w * 0.2f, h * 0.7f, w * 0.35f, h) }
                val p3 = Path().apply { moveTo(0f, h * 0.25f); lineTo(w, h * 0.2f) }
                drawPath(p1, road, style = androidx.compose.ui.graphics.drawscope.Stroke(width = 10.dp.toPx()))
                drawPath(p2, road, style = androidx.compose.ui.graphics.drawscope.Stroke(width = 7.dp.toPx()))
                drawPath(p3, road, style = androidx.compose.ui.graphics.drawscope.Stroke(width = 4.dp.toPx()))
            }
            // Pin with halo
            Box(Modifier.align(Alignment.Center).size(44.dp).clip(CircleShape).background(c.cobalt.copy(alpha = 0.18f)), contentAlignment = Alignment.Center) {
                Box(Modifier.size(30.dp).clip(CircleShape).background(c.cobalt), contentAlignment = Alignment.Center) {
                    OrbitIcon(Glyph.Location, null, size = 18.dp, tint = c.onCobalt)
                }
            }
            Row(
                Modifier
                    .align(Alignment.TopStart)
                    .padding(8.dp)
                    .clip(OrbitShapes.pill)
                    .background(if (darkOnLight) Color(0xCC101318) else c.surface)
                    .padding(horizontal = 8.dp, vertical = 3.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (location.live) {
                    Box(Modifier.size(6.dp).clip(CircleShape).background(if (darkOnLight) Color(0xFF34D399) else c.emerald))
                    Spacer(Modifier.width(5.dp))
                }
                OrbitText(if (location.live) "Live location" else "Location", style = Orbit.type.caption, color = if (darkOnLight) Color.White else c.text)
            }
        }
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                OrbitText(location.name, style = Orbit.type.bodyMedium, color = if (darkOnLight) Color(0xFF101318) else c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                OrbitText(location.address, style = Orbit.type.caption, color = if (darkOnLight) Color(0xFF4B5563) else c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (onToggleLive != null) {
                OrbitButton(
                    if (location.live) "Stop" else "Go live",
                    onClick = onToggleLive,
                    kind = if (location.live) ButtonKind.SECONDARY else ButtonKind.TEXT,
                    fillWidth = false,
                )
            }
        }
    }
}
