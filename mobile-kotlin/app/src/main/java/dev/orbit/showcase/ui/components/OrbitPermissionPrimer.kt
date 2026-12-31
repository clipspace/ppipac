package dev.orbit.showcase.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes

/**
 * In-app permission primer shown before the system prompt. Types:
 * "notifications", "camera", "microphone", "location", "photos".
 */
@Composable
fun OrbitPermissionPrimer(
    type: String,
    onAllow: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    titleOverride: String? = null,
    bodyOverride: String? = null,
) {
    val c = Orbit.colors
    val glyph = when (type) {
        "camera" -> Glyph.Camera
        "microphone" -> Glyph.Mic
        "location" -> Glyph.Location
        "photos" -> Glyph.Image
        else -> Glyph.Bell
    }
    val title = titleOverride ?: when (type) {
        "camera" -> "Allow camera access?"
        "microphone" -> "Allow microphone access?"
        "location" -> "Share your location?"
        "photos" -> "Open your photo library?"
        else -> "Turn on notifications?"
    }
    val body = bodyOverride ?: when (type) {
        "camera" -> "Orbit uses the camera only while you record a story, reel or photo."
        "microphone" -> "Voice notes are recorded only while you hold the record button."
        "location" -> "Location is shared only when you send it to a chat. Live location stops when you turn it off."
        "photos" -> "Pick local photos to send in a chat or publish to your feed."
        else -> "Get notified when someone replies, reacts or goes live. You can turn this off anytime in Settings."
    }
    Column(
        modifier
            .widthIn(max = 360.dp)
            .fillMaxWidth()
            .e2(OrbitShapes.dialog)
            .clip(OrbitShapes.dialog)
            .background(c.surface)
            .padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            Modifier.size(72.dp).clip(CircleShape).background(c.cobaltTint),
            contentAlignment = Alignment.Center,
        ) {
            OrbitIcon(glyph, null, size = 30.dp, tint = c.cobaltTintText)
        }
        Spacer(Modifier.height(16.dp))
        OrbitText(title, style = Orbit.type.title, color = c.text, textAlign = TextAlign.Center)
        Spacer(Modifier.height(8.dp))
        OrbitText(body, style = Orbit.type.bodySm, color = c.text2, textAlign = TextAlign.Center)
        Spacer(Modifier.height(20.dp))
        OrbitButton("Allow", onAllow)
        Spacer(Modifier.height(4.dp))
        OrbitButton("Not now", onDismiss, kind = ButtonKind.TEXT)
    }
}

/** Full-screen scrim wrapper for an in-app permission primer. */
@Composable
fun OrbitPermissionOverlay(
    type: String,
    onAllow: () -> Unit,
    onDismiss: () -> Unit,
) {
    val c = Orbit.colors
    Box(
        Modifier
            .fillMaxSize()
            .background(c.scrim)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = onDismiss,
            )
            .padding(24.dp),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier.clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                role = Role.Button,
                onClick = {},
            ),
        ) {
            OrbitPermissionPrimer(type = type, onAllow = onAllow, onDismiss = onDismiss)
        }
    }
}
