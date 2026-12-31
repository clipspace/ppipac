@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)

package dev.orbit.showcase.ui.components

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import dev.orbit.showcase.data.OrbitUser
import dev.orbit.showcase.data.Story
import dev.orbit.showcase.ui.icons.Glyph
import dev.orbit.showcase.ui.icons.OrbitIcon
import dev.orbit.showcase.ui.theme.Orbit
import dev.orbit.showcase.ui.theme.OrbitMotion
import dev.orbit.showcase.ui.theme.OrbitShapes
import dev.orbit.showcase.ui.theme.Space
import dev.orbit.showcase.ui.theme.rememberOrbitHaptics
import kotlinx.coroutines.launch

/* ------------------------------- Text & surfaces ------------------------------- */

@Composable
fun OrbitText(
    text: String,
    style: TextStyle = Orbit.type.body,
    color: Color = Orbit.colors.text,
    modifier: Modifier = Modifier,
    maxLines: Int = Int.MAX_VALUE,
    overflow: TextOverflow = TextOverflow.Clip,
    textAlign: TextAlign? = null,
) {
    Text(
        text = text,
        style = style,
        color = color,
        modifier = modifier,
        maxLines = maxLines,
        overflow = overflow,
        textAlign = textAlign,
    )
}

/** e1 floating elevation: dock, composer, scroll-to-bottom pill, snackbar, segmented thumb. */
@Composable
fun Modifier.e1(shape: Shape): Modifier {
    val c = Orbit.colors
    return this.shadow(
        elevation = if (c.isDark) 10.dp else 6.dp,
        shape = shape,
        clip = false,
        ambientColor = c.shadowE1,
        spotColor = c.shadowE1,
    )
}

/** e2 sheet / dialog / reaction tray elevation. */
@Composable
fun Modifier.e2(shape: Shape): Modifier {
    val c = Orbit.colors
    return this.shadow(
        elevation = if (c.isDark) 12.dp else 10.dp,
        shape = shape,
        clip = false,
        ambientColor = c.shadowE2,
        spotColor = c.shadowE2,
    )
}

/**
 * Translucent glass fill (whitelist only: dock, chat top bar, composer, sheets,
 * reaction tray, context menu). Uses the 96% solid fallback when reduced blur
 * support is unavailable; Android < 12 has no backdrop blur in this build.
 */
@Composable
fun Modifier.glass(shape: Shape, solidFallback: Boolean = false): Modifier {
    val c = Orbit.colors
    val fill = if (solidFallback) c.glassFallback else c.glassFill
    return this
        .clip(shape)
        .background(fill)
        .border(1.dp, c.hairline, shape)
}

@Composable
fun Modifier.pressScale(interaction: MutableInteractionSource, reduced: Boolean, down: Float = 0.97f): Modifier {
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(
        targetValue = if (pressed) down else 1f,
        animationSpec = if (reduced) tween(0) else tween(90),
        label = "pressScale",
    )
    return this.graphicsLayer {
        scaleX = scale
        scaleY = scale
    }
}

/* ------------------------------- Buttons ------------------------------- */

enum class ButtonKind { PRIMARY, SECONDARY, TEXT, DESTRUCTIVE }

@Composable
fun OrbitButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    kind: ButtonKind = ButtonKind.PRIMARY,
    enabled: Boolean = true,
    loading: Boolean = false,
    glyph: Glyph? = null,
    fillWidth: Boolean = true,
) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val bg: Color = when (kind) {
        ButtonKind.PRIMARY -> if (pressed) c.cobaltPressed else c.cobalt
        ButtonKind.SECONDARY -> Color.Transparent
        ButtonKind.TEXT -> Color.Transparent
        ButtonKind.DESTRUCTIVE -> c.dangerFill
    }
    val fg: Color = when (kind) {
        ButtonKind.PRIMARY -> c.onCobalt
        ButtonKind.SECONDARY -> c.text
        ButtonKind.TEXT -> c.cobaltText
        ButtonKind.DESTRUCTIVE -> Color.White
    }
    val shape = OrbitShapes.control
    val base = modifier
        .heightIn(min = 48.dp)
        .then(if (fillWidth) Modifier.fillMaxWidth() else Modifier)
        .pressScale(interaction, reduced)
        .graphicsLayer { alpha = if (enabled) 1f else 0.4f }
        .clip(shape)
        .background(bg)
        .then(
            when (kind) {
                ButtonKind.SECONDARY -> Modifier.border(1.dp, c.outline, shape)
                else -> Modifier
            },
        )
        .clickable(
            interactionSource = interaction,
            indication = LocalIndication.current,
            enabled = enabled && !loading,
            role = Role.Button,
            onClick = onClick,
        )
        .padding(horizontal = 16.dp, vertical = 10.dp)
    Row(
        modifier = base,
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (loading) {
            OrbitSpinner(size = 18.dp, color = fg)
            Spacer(Modifier.width(8.dp))
        } else if (glyph != null) {
            OrbitIcon(glyph, null, size = 20.dp, tint = fg)
            Spacer(Modifier.width(8.dp))
        }
        OrbitText(text, style = Orbit.type.button, color = fg, maxLines = 1)
    }
}

@Composable
fun OrbitIconButton(
    glyph: Glyph,
    contentDescription: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    iconSize: Dp = 22.dp,
    tint: Color = Orbit.colors.text,
    filled: Boolean = false,
    enabled: Boolean = true,
    longClickLabel: String? = null,
    onLongClick: (() -> Unit)? = null,
    size: Dp = 48.dp,
) {
    val reduced = Orbit.reducedMotion
    val interaction = remember { MutableInteractionSource() }
    val c = Orbit.colors
    val mod = modifier
        .size(size)
        .pressScale(interaction, reduced)
        .clip(CircleShape)
        .semantics { this.contentDescription = contentDescription; role = Role.Button }
        .then(
            if (onLongClick != null) {
                Modifier.combinedClickable(
                    interactionSource = interaction,
                    indication = LocalIndication.current,
                    enabled = enabled,
                    role = Role.Button,
                    onLongClickLabel = longClickLabel,
                    onLongClick = onLongClick,
                    onClick = onClick,
                )
            } else {
                Modifier.clickable(
                    interactionSource = interaction,
                    indication = LocalIndication.current,
                    enabled = enabled,
                    role = Role.Button,
                    onClick = onClick,
                )
            },
        )
        .graphicsLayer { alpha = if (enabled) 1f else 0.38f }
    Box(modifier = mod, contentAlignment = Alignment.Center) {
        OrbitIcon(glyph, null, size = iconSize, tint = tint, filled = filled)
    }
}

@Composable
fun OrbitSpinner(size: Dp = 18.dp, color: Color = Orbit.colors.cobaltText, stroke: Dp = 2.dp) {
    val reduced = Orbit.reducedMotion
    if (reduced) {
        Box(Modifier.size(size).clip(CircleShape).border(stroke, color.copy(alpha = 0.5f), CircleShape))
    } else {
        CircularProgressIndicator(
            modifier = Modifier.size(size),
            color = color,
            trackColor = color.copy(alpha = 0.18f),
            strokeWidth = stroke,
        )
    }
}

/* ------------------------------- Inputs ------------------------------- */

@Composable
fun OrbitTextField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    label: String? = null,
    error: String? = null,
    leadingGlyph: Glyph? = null,
    trailing: (@Composable () -> Unit)? = null,
    singleLine: Boolean = true,
    minHeight: Dp = 48.dp,
    maxLines: Int = if (singleLine) 1 else 5,
    enabled: Boolean = true,
    visualTransformation: VisualTransformation = VisualTransformation.None,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
    shape: Shape = OrbitShapes.control,
) {
    val c = Orbit.colors
    var focused by remember { mutableStateOf(false) }
    val hasError = error != null
    Column(modifier) {
        if (label != null) {
            OrbitText(label, style = Orbit.type.metaMedium, color = c.text2, modifier = Modifier.padding(start = 2.dp, bottom = 6.dp))
        }
        val borderColor = when {
            hasError -> c.dangerFill
            focused -> c.cobaltText
            else -> c.hairline
        }
        val borderWidth = if (focused || hasError) 2.dp else 1.dp
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = minHeight)
                .clip(shape)
                .background(c.surface2)
                .border(borderWidth, borderColor, shape)
                .padding(horizontal = 12.dp),
            verticalAlignment = if (singleLine) Alignment.CenterVertically else Alignment.Top,
        ) {
            if (leadingGlyph != null) {
                OrbitIcon(leadingGlyph, null, size = 18.dp, tint = c.text3)
                Spacer(Modifier.width(8.dp))
            }
            Box(Modifier.weight(1f).padding(vertical = if (singleLine) 0.dp else 10.dp)) {
                if (value.isEmpty()) {
                    OrbitText(placeholder, style = Orbit.type.body, color = c.text3, maxLines = 1)
                }
                BasicTextField(
                    value = value,
                    onValueChange = onValueChange,
                    enabled = enabled,
                    singleLine = singleLine,
                    maxLines = maxLines,
                    textStyle = Orbit.type.body.copy(color = c.text),
                    cursorBrush = SolidColor(c.cobaltText),
                    visualTransformation = visualTransformation,
                    keyboardOptions = keyboardOptions,
                    keyboardActions = keyboardActions,
                    modifier = Modifier
                        .fillMaxWidth()
                        .onFocusChanged { focused = it.isFocused },
                )
            }
            if (trailing != null) trailing()
        }
        if (error != null) {
            Row(Modifier.padding(top = 6.dp, start = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                OrbitIcon(Glyph.Warn, null, size = 14.dp, tint = c.danger)
                Spacer(Modifier.width(6.dp))
                OrbitText(error, style = Orbit.type.caption, color = c.danger)
            }
        }
    }
}

@Composable
fun OrbitToggle(checked: Boolean, onCheckedChange: (Boolean) -> Unit, modifier: Modifier = Modifier) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    val offset by animateDpAsState(
        targetValue = if (checked) 18.dp else 0.dp,
        animationSpec = OrbitMotion.d2(reduced),
        label = "toggleThumb",
    )
    val bg by animateFloatAsState(if (checked) 1f else 0f, OrbitMotion.d2(reduced), label = "toggleBg")
    val track = lerp(c.surface3, c.cobalt, bg)
    Box(
        modifier
            .size(44.dp, 26.dp)
            .clip(OrbitShapes.pill)
            .background(track)
            .clickable(role = Role.Switch) { onCheckedChange(!checked) }
            .padding(2.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        Box(
            Modifier
                .padding(start = offset)
                .size(22.dp)
                .clip(CircleShape)
                .background(Color.White),
        )
    }
}


/* ------------------------------- Chips, segments, badges ------------------------------- */

@Composable
fun OrbitChip(
    text: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    glyph: Glyph? = null,
) {
    val c = Orbit.colors
    val haptics = rememberOrbitHaptics()
    val bg = if (selected) c.cobalt else c.surface2
    val fg = if (selected) c.onCobalt else c.text
    Box(
        modifier
            .heightIn(min = 48.dp)
            .clickable(role = Role.Button) {
                haptics.tick()
                onClick()
            }
            .padding(vertical = 6.dp),
        contentAlignment = Alignment.Center,
    ) {
        Row(
            Modifier
                .height(36.dp)
                .clip(OrbitShapes.pill)
                .background(bg)
                .padding(horizontal = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (glyph != null) {
                OrbitIcon(glyph, null, size = 16.dp, tint = fg)
                Spacer(Modifier.width(6.dp))
            }
            OrbitText(text, style = Orbit.type.metaMedium, color = fg, maxLines = 1)
        }
    }
}

@Composable
fun OrbitSegmented(
    options: List<String>,
    selectedIndex: Int,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    val haptics = rememberOrbitHaptics()
    val shape = OrbitShapes.pill
    BoxWithConstraints(
        modifier
            .fillMaxWidth()
            .height(48.dp)
            .clip(shape)
            .background(c.surface2)
            .padding(4.dp),
    ) {
        val count = options.size.coerceAtLeast(1)
        val itemWidth = (maxWidth - 0.dp) / count
        val offset by animateDpAsState(
            targetValue = itemWidth * selectedIndex,
            animationSpec = OrbitMotion.d3(reduced),
            label = "segmentedThumb",
        )
        Box(
            Modifier
                .padding(start = offset.coerceAtLeast(0.dp))
                .width(itemWidth)
                .fillMaxHeight()
                .e1(shape)
                .clip(shape)
                .background(c.surface),
        )
        Row(Modifier.fillMaxSize()) {
            options.forEachIndexed { index, label ->
                val selected = index == selectedIndex
                Box(
                    Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .clickable(role = Role.Tab) {
                            if (!selected) haptics.tick()
                            onSelect(index)
                        }
                        .semantics { this.selected = selected },
                    contentAlignment = Alignment.Center,
                ) {
                    OrbitText(
                        label,
                        style = Orbit.type.metaMedium,
                        color = if (selected) c.text else c.text2,
                        maxLines = 1,
                    )
                }
            }
        }
    }
}

@Composable
fun OrbitBadge(count: Int, modifier: Modifier = Modifier, maxCount: Int = 99) {
    val c = Orbit.colors
    val text = dev.orbit.showcase.data.OrbitLogic.badgeLabel(count, maxCount)
    Box(
        modifier
            .heightIn(min = 20.dp)
            .widthIn(min = 20.dp)
            .clip(OrbitShapes.pill)
            .background(c.cobalt)
            .padding(horizontal = 6.dp, vertical = 2.dp),
        contentAlignment = Alignment.Center,
    ) {
        OrbitText(text, style = Orbit.type.captionBold, color = c.onCobalt, maxLines = 1)
    }
}

/* ------------------------------- Avatars & stories ------------------------------- */

enum class AvatarRing { NONE, STORY, SEEN, OWN }

@Composable
fun OrbitAvatar(
    initials: String,
    colorKey: Int,
    size: Dp,
    modifier: Modifier = Modifier,
    photo: String? = null,
    ring: AvatarRing = AvatarRing.NONE,
    online: Boolean = false,
    storyTap: (() -> Unit)? = null,
) {
    val c = Orbit.colors
    val tone = c.avatarTones[((colorKey % c.avatarTones.size) + c.avatarTones.size) % c.avatarTones.size]
    val ringPadding = when (ring) {
        AvatarRing.NONE -> 0.dp
        AvatarRing.STORY, AvatarRing.OWN -> 3.dp
        AvatarRing.SEEN -> 2.dp
    }
    val outer = size + ringPadding + ringPadding + if (ring == AvatarRing.NONE) 0.dp else 4.dp
    Box(modifier.size(outer), contentAlignment = Alignment.Center) {
        // Ring layer
        when (ring) {
            AvatarRing.STORY -> Box(
                Modifier
                    .fillMaxSize()
                    .clip(CircleShape)
                    .background(Brush.linearGradient(c.storyGradient, start = Offset(0f, 0f), end = Offset(1000f, 1000f))),
            )
            AvatarRing.SEEN -> Box(
                Modifier
                    .fillMaxSize()
                    .clip(CircleShape)
                    .border(1.5.dp, c.text3, CircleShape),
            )
            AvatarRing.OWN -> Box(
                Modifier
                    .fillMaxSize()
                    .clip(CircleShape)
                    .border(1.dp, c.hairline, CircleShape),
            )
            AvatarRing.NONE -> Unit
        }
        Box(
            Modifier
                .size(if (ring == AvatarRing.NONE) size else size + 3.dp)
                .clip(CircleShape)
                .background(c.bg)
                .padding(if (ring == AvatarRing.NONE) 0.dp else 1.5.dp)
                .clip(CircleShape)
                .background(tone),
            contentAlignment = Alignment.Center,
        ) {
            if (photo != null && OrbitPhotos.res(photo) != null) {
                OrbitImage(photo, null, Modifier.fillMaxSize(), shape = CircleShape)
            } else {
                OrbitText(
                    initials,
                    style = Orbit.type.button.copy(fontSize = (size.value * 0.36f).sp),
                    color = Color.White,
                    maxLines = 1,
                )
            }
        }
        if (online) {
            Box(
                Modifier
                    .align(Alignment.BottomEnd)
                    .size(12.dp)
                    .clip(CircleShape)
                    .background(c.emerald)
                    .border(2.dp, c.bg, CircleShape),
            )
        }
        if (ring == AvatarRing.OWN) {
            Box(
                Modifier
                    .align(Alignment.BottomEnd)
                    .size(20.dp)
                    .clip(CircleShape)
                    .background(c.cobalt)
                    .border(2.dp, c.bg, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                OrbitIcon(Glyph.Plus, null, size = 12.dp, tint = c.onCobalt)
            }
        }
    }
}

@Composable
fun StoryRing(
    story: Story,
    user: OrbitUser,
    onClick: () -> Unit,
    onLongPress: () -> Unit = {},
    modifier: Modifier = Modifier,
) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    val haptics = rememberOrbitHaptics()
    val interaction = remember { MutableInteractionSource() }
    val ring = when {
        story.isOwn -> AvatarRing.OWN
        story.allSeen -> AvatarRing.SEEN
        else -> AvatarRing.STORY
    }
    Column(
        modifier
            .width(68.dp)
            .pressScale(interaction, reduced, 0.95f)
            .combinedClickable(
                interactionSource = interaction,
                indication = LocalIndication.current,
                role = Role.Button,
                onLongClickLabel = "Preview story",
                onLongClick = {
                    haptics.medium()
                    onLongPress()
                },
                onClick = {
                    haptics.tick()
                    onClick()
                },
            )
            .padding(vertical = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        OrbitAvatar(
            initials = user.initials,
            colorKey = user.colorKey,
            size = 56.dp,
            photo = user.photo,
            ring = ring,
            storyTap = onClick,
        )
        Spacer(Modifier.height(6.dp))
        OrbitText(
            text = if (story.isOwn) "Add story" else user.name.substringBefore(" "),
            style = Orbit.type.caption,
            color = if (story.isOwn) c.text2 else c.text,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

/* ------------------------------- States, banners, skeletons ------------------------------- */

@Composable
fun OrbitSkeleton(modifier: Modifier = Modifier, shape: Shape = OrbitShapes.small) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion || Orbit.dataSaver
    val alpha = if (reduced) {
        0.8f
    } else {
        val transition = rememberInfiniteTransition(label = "skeleton")
        val a by transition.animateFloat(
            initialValue = 0.55f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(tween(800), repeatMode = androidx.compose.animation.core.RepeatMode.Reverse),
            label = "skeletonAlpha",
        )
        a
    }
    Box(
        modifier
            .clip(shape)
            .background(c.surface2)
            .graphicsLayer { this.alpha = alpha },
    )
}

@Composable
fun EmptyState(
    glyph: Glyph,
    title: String,
    body: String,
    modifier: Modifier = Modifier,
    primaryLabel: String? = null,
    onPrimary: (() -> Unit)? = null,
    secondaryLabel: String? = null,
    onSecondary: (() -> Unit)? = null,
) {
    val c = Orbit.colors
    Column(
        modifier
            .fillMaxWidth()
            .padding(horizontal = 24.dp, vertical = 32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            Modifier
                .size(72.dp)
                .clip(CircleShape)
                .background(c.cobaltTint),
            contentAlignment = Alignment.Center,
        ) {
            OrbitIcon(glyph, null, size = 28.dp, tint = c.cobaltTintText)
        }
        Spacer(Modifier.height(16.dp))
        OrbitText(title, style = Orbit.type.titleSm, color = c.text, textAlign = TextAlign.Center)
        Spacer(Modifier.height(6.dp))
        OrbitText(body, style = Orbit.type.bodySm, color = c.text2, textAlign = TextAlign.Center, modifier = Modifier.widthIn(max = 260.dp))
        if (primaryLabel != null && onPrimary != null) {
            Spacer(Modifier.height(20.dp))
            OrbitButton(primaryLabel, onPrimary, modifier = Modifier.widthIn(max = 260.dp), fillWidth = true)
        }
        if (secondaryLabel != null && onSecondary != null) {
            Spacer(Modifier.height(8.dp))
            OrbitButton(secondaryLabel, onSecondary, kind = ButtonKind.TEXT, fillWidth = false)
        }
    }
}

@Composable
fun OfflineBanner(onRetry: () -> Unit, text: String = "Offline. Showing saved chats.", modifier: Modifier = Modifier) {
    val c = Orbit.colors
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .background(c.surface2)
            .padding(start = 16.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        OrbitIcon(Glyph.Globe, null, size = 16.dp, tint = c.text2)
        Spacer(Modifier.width(8.dp))
        OrbitText(text, style = Orbit.type.meta, color = c.text, modifier = Modifier.weight(1f), maxLines = 2)
        OrbitButton("Retry", onRetry, kind = ButtonKind.TEXT, fillWidth = false)
    }
}

data class SnackbarData(
    val id: Long,
    val message: String,
    val actionLabel: String? = null,
    val onAction: (() -> Unit)? = null,
)

@Composable
fun OrbitSnackbarHost(
    snackbar: SnackbarData?,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = Orbit.colors
    if (snackbar == null) return
    var dragX by remember(snackbar.id) { mutableFloatStateOf(0f) }
    val alpha by animateFloatAsState(if (snackbar != null) 1f else 0f, label = "snackAlpha")
    Box(
        modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp)
            .graphicsLayer {
                translationX = dragX
                this.alpha = alpha
            },
        contentAlignment = Alignment.Center,
    ) {
        Row(
            Modifier
                .heightIn(min = 48.dp)
                .widthIn(max = 520.dp)
                .e1(OrbitShapes.control)
                .clip(OrbitShapes.control)
                .background(c.inverseBg)
                .pointerInput(snackbar.id) {
                    detectHorizontalDragGestures(
                        onHorizontalDrag = { change, amount ->
                            change.consume()
                            dragX += amount
                        },
                        onDragEnd = {
                            if (kotlin.math.abs(dragX) > 120f) onDismiss() else dragX = 0f
                        },
                        onDragCancel = { dragX = 0f },
                    )
                }
                .padding(start = 16.dp, end = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OrbitText(snackbar.message, style = Orbit.type.bodySm, color = c.inverseText, modifier = Modifier.weight(1f, fill = false))
            if (snackbar.actionLabel != null && snackbar.onAction != null) {
                Spacer(Modifier.width(8.dp))
                Box(
                    Modifier
                        .heightIn(min = 48.dp)
                        .clickable(role = Role.Button) {
                            snackbar.onAction.invoke()
                            onDismiss()
                        }
                        .padding(horizontal = 12.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    OrbitText(snackbar.actionLabel, style = Orbit.type.button, color = c.cobaltText)
                }
            } else {
                Spacer(Modifier.width(12.dp))
            }
        }
    }
}

/* ------------------------------- Sheet, dialog, tray ------------------------------- */

@Composable
fun OrbitSheet(
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    val haptics = rememberOrbitHaptics()
    val scope = rememberCoroutineScope()
    val offsetY = remember { androidx.compose.animation.core.Animatable(1f) }
    var sheetHeightPx by remember { mutableFloatStateOf(1f) }

    fun dismissNow() {
        haptics.medium()
        scope.launch {
            offsetY.animateTo(1f, OrbitMotion.exitTween(reduced))
            onDismiss()
        }
    }

    androidx.compose.runtime.LaunchedEffect(Unit) {
        offsetY.snapTo(1f)
        offsetY.animateTo(0f, OrbitMotion.d4(reduced))
    }

    Box(Modifier.fillMaxSize().then(modifier)) {
        Box(
            Modifier
                .fillMaxSize()
                .graphicsLayer { alpha = 1f - offsetY.value.coerceIn(0f, 1f) }
                .background(c.scrim)
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClickLabel = "Dismiss sheet",
                    onClick = { dismissNow() },
                ),
        )
        var dragPx = 0f
        Column(
            Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .widthIn(max = 640.dp)
                .graphicsLayer {
                    translationY = offsetY.value * sheetHeightPx
                }
                .onSizeChanged { sheetHeightPx = it.height.toFloat().coerceAtLeast(1f) }
                .e2(OrbitShapes.sheet)
                .glass(OrbitShapes.sheet)
                .pointerInput(Unit) {
                    detectVerticalDragGestures(
                        onDragStart = { dragPx = 0f },
                        onVerticalDrag = { change, amount ->
                            change.consume()
                            dragPx += amount
                            scope.launch {
                                val minFraction = 0f
                                val next = (offsetY.value + amount / sheetHeightPx).coerceAtLeast(minFraction)
                                offsetY.snapTo(next)
                            }
                        },
                        onDragEnd = {
                            if (offsetY.value > 0.35f || dragPx > 160f) {
                                haptics.medium()
                                scope.launch {
                                    offsetY.animateTo(1f, OrbitMotion.exitTween(reduced))
                                    onDismiss()
                                }
                            } else {
                                haptics.medium()
                                scope.launch { offsetY.animateTo(0f, OrbitMotion.d4(reduced)) }
                            }
                        },
                        onDragCancel = {
                            scope.launch { offsetY.animateTo(0f, OrbitMotion.d4(reduced)) }
                        },
                    )
                }
                .navigationBarsPadding(),
        ) {
            Box(
                Modifier
                    .fillMaxWidth()
                    .padding(top = 10.dp, bottom = 6.dp),
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    Modifier
                        .size(40.dp, 4.dp)
                        .clip(OrbitShapes.pill)
                        .background(c.text3),
                )
            }
            content()
            Spacer(Modifier.height(12.dp))
        }
    }
}

@Composable
fun OrbitDialog(
    title: String,
    body: String,
    confirmLabel: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
    dismissLabel: String = "Cancel",
    destructive: Boolean = false,
) {
    val c = Orbit.colors
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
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
            Column(
                Modifier
                    .widthIn(max = 360.dp)
                    .fillMaxWidth()
                    .e2(OrbitShapes.dialog)
                    .clip(OrbitShapes.dialog)
                    .background(c.surface)
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        onClick = {},
                    )
                    .padding(20.dp),
            ) {
                OrbitText(title, style = Orbit.type.title, color = c.text)
                Spacer(Modifier.height(8.dp))
                OrbitText(body, style = Orbit.type.bodySm, color = c.text2)
                Spacer(Modifier.height(20.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    OrbitButton(dismissLabel, onDismiss, Modifier.weight(1f), kind = ButtonKind.SECONDARY)
                    OrbitButton(
                        confirmLabel, onConfirm, Modifier.weight(1f),
                        kind = if (destructive) ButtonKind.DESTRUCTIVE else ButtonKind.PRIMARY,
                    )
                }
            }
        }
    }
}

/* ------------------------------- Navigation ------------------------------- */

enum class OrbitTab(val label: String, val glyph: Glyph) {
    HOME("Home", Glyph.Home),
    CHATS("Chats", Glyph.Chats),
    REELS("Reels", Glyph.Reels),
    YOU("You", Glyph.You),
}

@Composable
fun GlassDock(
    selected: OrbitTab,
    unreadTotal: Int,
    onSelect: (OrbitTab) -> Unit,
    onCreate: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = Orbit.colors
    val reduced = Orbit.reducedMotion
    val haptics = rememberOrbitHaptics()
    val shape = OrbitShapes.pill
    val items: List<OrbitTab?> = listOf(OrbitTab.HOME, OrbitTab.CHATS, null, OrbitTab.REELS, OrbitTab.YOU)
    BoxWithConstraints(
        modifier
            .fillMaxWidth()
            .height(56.dp)
            .e1(shape)
            .glass(shape)
            .padding(horizontal = 4.dp),
    ) {
        val slotWidth = maxWidth / items.size
        val selectedSlot = items.indexOf(selected).let { if (it < 0) 0 else it }
        val pillOffset by animateDpAsState(
            targetValue = slotWidth * selectedSlot,
            animationSpec = OrbitMotion.d3(reduced),
            label = "dockPill",
        )
        // Sliding cobalt-tint pill indicator
        Box(
            Modifier
                .padding(start = pillOffset)
                .width(slotWidth)
                .fillMaxHeight()
                .padding(vertical = 4.dp, horizontal = 6.dp)
                .clip(OrbitShapes.pill)
                .background(c.cobaltTint),
        )
        Row(Modifier.fillMaxSize()) {
            items.forEach { tab ->
                Box(Modifier.weight(1f).fillMaxHeight(), contentAlignment = Alignment.Center) {
                    if (tab == null) {
                        Box(
                            Modifier
                                .size(48.dp)
                                .clip(CircleShape)
                                .background(c.cobalt)
                                .clickable(role = Role.Button, onClickLabel = "Create") {
                                    haptics.tick()
                                    onCreate()
                                }
                                .semantics { contentDescription = "Create" },
                            contentAlignment = Alignment.Center,
                        ) {
                            OrbitIcon(Glyph.Plus, null, size = 24.dp, tint = c.onCobalt)
                        }
                    } else {
                        val active = tab == selected
                        Column(
                            Modifier
                                .fillMaxSize()
                                .clickable(role = Role.Tab) {
                                    if (!active) haptics.tick()
                                    onSelect(tab)
                                }
                                .semantics {
                                    this.selected = active
                                    contentDescription = if (tab == OrbitTab.CHATS && unreadTotal > 0) {
                                        "${tab.label}, $unreadTotal unread"
                                    } else tab.label
                                },
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.Center,
                        ) {
                            Box {
                                if (tab == OrbitTab.YOU) {
                                    OrbitAvatar("AN", 3, 24.dp)
                                } else {
                                    OrbitIcon(
                                        tab.glyph, null, size = 22.dp,
                                        tint = if (active) c.cobaltText else c.text3,
                                        filled = active,
                                    )
                                }
                                if (tab == OrbitTab.CHATS && unreadTotal > 0) {
                                    val label = dev.orbit.showcase.data.OrbitLogic.dockUnread(unreadTotal)
                                    Box(
                                        Modifier
                                            .align(Alignment.TopEnd)
                                            .padding(start = 12.dp)
                                            .heightIn(min = 16.dp)
                                            .clip(OrbitShapes.pill)
                                            .background(c.cobalt)
                                            .padding(horizontal = 4.dp),
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        OrbitText(label ?: "", style = Orbit.type.captionBold, color = c.onCobalt, maxLines = 1)
                                    }
                                }
                            }
                            Spacer(Modifier.height(2.dp))
                            OrbitText(
                                tab.label,
                                style = Orbit.type.caption,
                                color = if (active) c.cobaltText else c.text3,
                                maxLines = 1,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun NavRail(
    selected: OrbitTab,
    unreadTotal: Int,
    onSelect: (OrbitTab) -> Unit,
    onCreate: () -> Unit,
    onSettings: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = Orbit.colors
    val haptics = rememberOrbitHaptics()
    Column(
        modifier
            .width(80.dp)
            .fillMaxHeight()
            .background(c.bg)
            .statusBarsPadding()
            .navigationBarsPadding()
            .padding(vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        OrbitText("orbit", style = Orbit.type.wordmark, color = c.text, maxLines = 1, modifier = Modifier.padding(bottom = 8.dp))
        listOf(OrbitTab.HOME, OrbitTab.CHATS, null, OrbitTab.REELS, OrbitTab.YOU).forEach { tab ->
            if (tab == null) {
                Box(
                    Modifier
                        .size(48.dp)
                        .clip(CircleShape)
                        .background(c.cobalt)
                        .clickable(role = Role.Button) {
                            haptics.tick()
                            onCreate()
                        }
                        .semantics { contentDescription = "Create" },
                    contentAlignment = Alignment.Center,
                ) {
                    OrbitIcon(Glyph.Plus, null, size = 24.dp, tint = c.onCobalt)
                }
            } else {
                val active = tab == selected
                Column(
                    Modifier
                        .fillMaxWidth()
                        .clickable(role = Role.Tab) {
                            if (!active) haptics.tick()
                            onSelect(tab)
                        }
                        .semantics { this.selected = active },
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Box(
                        Modifier
                            .size(48.dp)
                            .clip(OrbitShapes.media)
                            .background(if (active) c.cobaltTint else Color.Transparent),
                        contentAlignment = Alignment.Center,
                    ) {
                        if (tab == OrbitTab.YOU) {
                            OrbitAvatar("AN", 3, 26.dp)
                        } else {
                            OrbitIcon(tab.glyph, null, size = 24.dp, tint = if (active) c.cobaltText else c.text3, filled = active)
                        }
                        if (tab == OrbitTab.CHATS && unreadTotal > 0) {
                            Box(Modifier.align(Alignment.TopEnd).padding(4.dp)) {
                                OrbitBadge(unreadTotal, maxCount = 9)
                            }
                        }
                    }
                    Spacer(Modifier.height(2.dp))
                    OrbitText(tab.label, style = Orbit.type.caption, color = if (active) c.cobaltText else c.text3)
                }
            }
        }
        Spacer(Modifier.weight(1f))
        Column(
            Modifier
                .fillMaxWidth()
                .clickable(role = Role.Button) {
                    haptics.tick()
                    onSettings()
                }
                .padding(vertical = 4.dp)
                .semantics { contentDescription = "Settings" },
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) {
                OrbitIcon(Glyph.Settings, null, size = 22.dp, tint = c.text3)
            }
            OrbitText("Settings", style = Orbit.type.caption, color = c.text3)
        }
    }
}

/* ------------------------------- Settings rows ------------------------------- */

@Composable
fun SettingsGroup(
    title: String? = null,
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    val c = Orbit.colors
    Column(modifier.fillMaxWidth().padding(horizontal = 8.dp)) {
        if (title != null) {
            OrbitText(
                title,
                style = Orbit.type.metaMedium,
                color = c.text3,
                modifier = Modifier.padding(start = 16.dp, top = 16.dp, bottom = 8.dp),
            )
        }
        Column(
            Modifier
                .fillMaxWidth()
                .clip(OrbitShapes.bubble)
                .background(c.surface),
            content = content,
        )
    }
}

@Composable
fun SettingsRow(
    glyph: Glyph,
    label: String,
    modifier: Modifier = Modifier,
    value: String? = null,
    danger: Boolean = false,
    onClick: (() -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
    showDivider: Boolean = false,
) {
    val c = Orbit.colors
    Column {
        Row(
            modifier
                .fillMaxWidth()
                .heightIn(min = 56.dp)
                .then(
                    if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier,
                )
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OrbitIcon(glyph, null, size = 22.dp, tint = if (danger) c.danger else c.text2)
            Spacer(Modifier.width(12.dp))
            OrbitText(
                label,
                style = Orbit.type.label,
                color = if (danger) c.danger else c.text,
                modifier = Modifier.weight(1f),
                maxLines = 2,
            )
            if (value != null) {
                OrbitText(value, style = Orbit.type.bodySm, color = c.text2, maxLines = 1)
                Spacer(Modifier.width(6.dp))
            }
            when {
                trailing != null -> trailing()
                onClick != null -> OrbitIcon(Glyph.ChevronRight, null, size = 18.dp, tint = c.text3)
            }
        }
        if (showDivider) {
            Box(
                Modifier
                    .padding(start = 56.dp)
                    .fillMaxWidth()
                    .height(1.dp)
                    .background(c.hairline),
            )
        }
    }
}

@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier) {
    OrbitText(
        text,
        style = Orbit.type.titleSm,
        color = Orbit.colors.text,
        modifier = modifier.semantics { heading() },
    )
}

@Composable
fun TopBarTitle(text: String, modifier: Modifier = Modifier) {
    OrbitText(
        text,
        style = Orbit.type.headline,
        color = Orbit.colors.text,
        modifier = modifier.semantics { heading() },
    )
}


@Composable
fun VerticalRule(modifier: Modifier = Modifier) {
    Box(modifier.fillMaxHeight().width(1.dp).background(Orbit.colors.hairline))
}
