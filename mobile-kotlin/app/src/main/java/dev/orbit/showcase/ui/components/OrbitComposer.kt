package dev.orbit.showcase.ui.components

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitShapes

/**
 * Floating glass composer capsule: r28, min 52dp, grows 1–5 lines, reply/edit bar,
 * attach + sticker + camera/mic ↔ 40dp cobalt send morph (160ms, reduced: fade).
 */
@Composable
fun OrbitComposer(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String = "Message",
    replyTitle: String? = null,
    replyPreview: String? = null,
    editing: Boolean = false,
    onCancelContext: (() -> Unit)? = null,
    onAttach: (() -> Unit)? = null,
    onSticker: (() -> Unit)? = null,
    onCamera: (() -> Unit)? = null,
    onSend: () -> Unit = {},
    onSchedule: (() -> Unit)? = null,
    sendEnabled: Boolean = true,
    glass: Boolean = true,
) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    val shape = OrbitShapes.sheetFull
    Column(
        modifier
            .fillMaxWidth()
            .widthIn(max = 640.dp)
            .e1(shape)
            .then(if (glass) Modifier.glass(shape) else Modifier.clip(shape).background(c.surface))
            .animateContentSize(animationSpec = if (reduced) snap() else tween(120)),
    ) {
        if (replyTitle != null || editing) {
            Row(
                Modifier.fillMaxWidth().padding(start = 12.dp, end = 4.dp, top = 8.dp)
                    .then(if (editing) Modifier.clip(OrbitShapes.poll).background(c.surface3) else Modifier),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.width(3.dp).height(32.dp).clip(OrbitShapes.pill).background(if (editing) c.text3 else c.cobalt))
                Spacer(Modifier.width(8.dp))
                Column(Modifier.weight(1f)) {
                    OrbitText(replyTitle ?: "Editing message", style = Orbit.type.metaMedium, color = if (editing) c.text else c.cobaltText, maxLines = 1)
                    if (replyPreview != null) OrbitText(replyPreview, style = Orbit.type.meta, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                if (onCancelContext != null) OrbitIconButton(Glyph.Close, "Cancel reply", onClick = onCancelContext, iconSize = 20.dp, tint = c.text2)
            }
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp), verticalAlignment = Alignment.Bottom) {
            if (onAttach != null) OrbitIconButton(Glyph.Plus, "Add attachment", onClick = onAttach, tint = c.text2)
            Box(Modifier.weight(1f).heightIn(min = 40.dp, max = 120.dp).padding(vertical = 10.dp), contentAlignment = Alignment.CenterStart) {
                if (value.isEmpty()) OrbitText(placeholder, style = Orbit.type.body, color = c.text3, maxLines = 1)
                BasicTextField(
                    value = value,
                    onValueChange = onValueChange,
                    textStyle = Orbit.type.body.copy(color = c.text),
                    cursorBrush = SolidColor(c.cobaltText),
                    maxLines = 5,
                    keyboardOptions = KeyboardOptions.Default,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            if (onSticker != null) OrbitIconButton(Glyph.Smile, "Stickers and emoji", onClick = onSticker, tint = c.text2)
            if (onSchedule != null && value.isNotBlank()) OrbitIconButton(Glyph.Clock, "Schedule send", onClick = onSchedule, tint = c.text2)
            AnimatedContent(
                targetState = value.isNotBlank(),
                transitionSpec = {
                    if (reduced) fadeIn(tween(0)) togetherWith fadeOut(tween(0))
                    else (fadeIn(tween(160)) + scaleIn(initialScale = 0.8f, animationSpec = tween(160))) togetherWith
                        (fadeOut(tween(120)) + scaleOut(targetScale = 0.8f, animationSpec = tween(120)))
                },
                label = "orbitComposerTrailing",
            ) { hasText ->
                if (hasText) {
                    Box(
                        Modifier.size(48.dp).clip(CircleShape)
                            .clickable(enabled = sendEnabled, role = Role.Button, onClickLabel = "Send message", onClick = onSend)
                            .semantics { contentDescription = "Send message" },
                        contentAlignment = Alignment.Center,
                    ) {
                        Box(Modifier.size(40.dp).clip(CircleShape).background(if (sendEnabled) c.cobalt else c.surface3), contentAlignment = Alignment.Center) {
                            OrbitIcon(Glyph.Send, null, size = 20.dp, tint = if (sendEnabled) c.onCobalt else c.text3)
                        }
                    }
                } else if (onCamera != null) {
                    OrbitIconButton(Glyph.Camera, "Camera", onClick = onCamera, tint = c.text2)
                } else {
                    Spacer(Modifier.width(48.dp))
                }
            }
        }
    }
}
