package dev.ppipac.spike.ui

import android.animation.ValueAnimator
import android.content.Context
import android.provider.Settings
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import dev.ppipac.spike.data.DIALOG_DISMISS_LABEL
import dev.ppipac.spike.data.DialogAction
import dev.ppipac.spike.data.DialogEvent
import dev.ppipac.spike.data.DialogRequest
import dev.ppipac.spike.data.DialogState
import dev.ppipac.spike.data.DialogTone
import dev.ppipac.spike.data.dialogActions
import dev.ppipac.spike.data.dialogReducer
import dev.ppipac.spike.data.dialogTone
import dev.ppipac.spike.data.emptyDialogState
import dev.ppipac.spike.data.pressDialogAction
import kotlin.math.sqrt

/**
 * Visual tokens for the shared in-app dialog, from the RN dialog's style
 * table and motion vocabulary (graphite dark palette).
 */
internal object DialogTokens {
    const val maxWidthDp = 420
    const val rootPaddingDp = 24
    const val cardPaddingDp = 24
    const val cardBorderWidthDp = 1f
    const val cardRadiusDp = 16
    const val cardGapDp = 24
    const val copyGapDp = 8
    const val actionGapDp = 8
    const val actionMinHeightDp = 48
    const val actionHorizontalPaddingDp = 16
    const val actionRadiusDp = 12
    const val actionBorderWidthDp = 1f
    const val backdropAlpha = 0.42f
    const val pressedAlpha = 0.78f
    const val cardElevationDp = 14
    const val enterScale = 0.96f
    const val springDamping = 22f
    const val springStiffness = 300f
    const val springMass = 0.8f
    const val backdropFadeMs = 220
    const val fadeEasingX1 = 0.2f
    const val fadeEasingY1 = 0f
    const val fadeEasingX2 = 0.2f
    const val fadeEasingY2 = 1f

    /**
     * Compose's spring spec takes a mass-normalised stiffness and a damping
     * ratio; these keep the RN spring's physical response (damping 22,
     * stiffness 300, mass 0.8 -> ω = sqrt(300/0.8), ζ = 22/(2·sqrt(300·0.8))).
     */
    fun springDampingRatio(): Float =
        springDamping / (2f * sqrt(springStiffness * springMass))

    fun springStiffnessNormalized(): Float = springStiffness / springMass
}

/** Android's system reduced-motion switch (animator duration scale 0). */
internal fun isReducedMotion(animatorDurationScale: Float, animatorsEnabled: Boolean): Boolean =
    !animatorsEnabled || animatorDurationScale == 0f

@Composable
private fun rememberReducedMotion(): Boolean {
    val context = LocalContext.current
    return remember(context) {
        val scale = Settings.Global.getFloat(
            context.contentResolver,
            Settings.Global.ANIMATOR_DURATION_SCALE,
            1f,
        )
        isReducedMotion(scale, ValueAnimator.areAnimatorsEnabled())
    }
}

/**
 * State holder for the dialog host: it reduces `show` / `dismiss` events and
 * runs an action press through the shared dismiss-before-callback rule.
 * Screens reach it through [LocalDialog].
 */
class DialogHost(initialState: DialogState = emptyDialogState) {
    var state by mutableStateOf(initialState)
        private set

    fun show(dialog: DialogRequest) {
        state = dialogReducer(state, DialogEvent.Show(dialog))
    }

    fun dismiss(request: DialogRequest) {
        if (state.current !== request) return
        state = dialogReducer(state, DialogEvent.Dismiss)
    }

    fun press(request: DialogRequest, action: DialogAction) {
        val pressed = pressDialogAction(state, request, action) ?: return
        state = pressed.state
        pressed.onPress?.invoke()
    }
}

@Composable
fun rememberDialogHost(): DialogHost = remember { DialogHost() }

val LocalDialog = staticCompositionLocalOf<DialogHost> {
    error("LocalDialog requires a PpipacDialogHost")
}

/**
 * Hosts the shared dialog above the app content. Mounted once above the route
 * switcher so a request survives a route change and paints over sheets.
 */
@Composable
fun PpipacDialogHost(
    host: DialogHost,
    reducedMotion: Boolean = rememberReducedMotion(),
    content: @Composable () -> Unit,
) {
    CompositionLocalProvider(LocalDialog provides host) {
        content()
        DialogOverlay(host = host, reducedMotion = reducedMotion)
    }
}

/**
 * Reads the host state in its own restart scope so showing or dismissing a
 * dialog does not invalidate [PpipacDialogHost]'s content (the route
 * crossfade).
 */
@Composable
private fun DialogOverlay(host: DialogHost, reducedMotion: Boolean) {
    val current = host.state.current
    if (current != null) {
        PpipacDialog(
            dialog = current,
            onDismiss = { host.dismiss(current) },
            onAction = host::press,
            reducedMotion = reducedMotion,
        )
    }
}

/**
 * The app's own alert card: a raised paper card on an ink-washed backdrop,
 * rendered in its own full-screen dialog window. The backdrop and system back
 * dismiss it without invoking any action callback; buttons dismiss first and
 * then run their callback.
 */
@Composable
fun PpipacDialog(
    dialog: DialogRequest,
    onDismiss: () -> Unit,
    onAction: (DialogRequest, DialogAction) -> Unit,
    modifier: Modifier = Modifier,
    reducedMotion: Boolean = false,
) {
    val actions = remember(dialog) { dialogActions(dialog) }
    val scale = remember {
        Animatable(if (reducedMotion) 1f else DialogTokens.enterScale)
    }
    val fade = remember { Animatable(if (reducedMotion) 1f else 0f) }

    // The fade runs only while the window stays mounted: promoting a queued
    // request keeps scale at 1 and does not replay the entrance.
    LaunchedEffect(reducedMotion) {
        if (reducedMotion) {
            fade.snapTo(1f)
        } else {
            fade.animateTo(
                targetValue = 1f,
                animationSpec = tween(
                    durationMillis = DialogTokens.backdropFadeMs,
                    easing = CubicBezierEasing(
                        DialogTokens.fadeEasingX1,
                        DialogTokens.fadeEasingY1,
                        DialogTokens.fadeEasingX2,
                        DialogTokens.fadeEasingY2,
                    ),
                ),
            )
        }
    }
    LaunchedEffect(dialog, reducedMotion) {
        if (reducedMotion) {
            scale.snapTo(1f)
        } else {
            scale.animateTo(
                targetValue = 1f,
                animationSpec = spring(
                    dampingRatio = DialogTokens.springDampingRatio(),
                    stiffness = DialogTokens.springStiffnessNormalized(),
                    visibilityThreshold = 0.001f,
                ),
            )
        }
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(
            dismissOnBackPress = true,
            dismissOnClickOutside = false,
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false,
        ),
    ) {
        val view = LocalView.current
        SideEffect {
            (view.parent as? DialogWindowProvider)?.window?.apply {
                setDimAmount(0f)
                setBackgroundDrawable(
                    android.graphics.drawable.ColorDrawable(android.graphics.Color.TRANSPARENT),
                )
            }
        }
        Box(modifier = modifier.fillMaxSize()) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .graphicsLayer { alpha = fade.value }
                    .background(Ppipac.text.copy(alpha = DialogTokens.backdropAlpha))
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        role = Role.Button,
                        onClick = onDismiss,
                    )
                    .semantics { contentDescription = DIALOG_DISMISS_LABEL },
            )
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(DialogTokens.rootPaddingDp.dp),
                contentAlignment = Alignment.Center,
            ) {
                DialogCard(
                    dialog = dialog,
                    actions = actions,
                    scale = scale,
                    fade = fade,
                    onAction = onAction,
                )
            }
        }
    }
}

@Composable
private fun DialogCard(
    dialog: DialogRequest,
    actions: List<DialogAction>,
    scale: Animatable<Float, *>,
    fade: Animatable<Float, *>,
    onAction: (DialogRequest, DialogAction) -> Unit,
) {
    val shape = RoundedCornerShape(DialogTokens.cardRadiusDp.dp)
    Column(
        modifier = Modifier
            .widthIn(max = DialogTokens.maxWidthDp.dp)
            .fillMaxWidth()
            .graphicsLayer {
                alpha = fade.value
                scaleX = scale.value
                scaleY = scale.value
            }
            // RN's shadowColor is iOS-only; Android renders the native black
            // elevation shadow from `elevation` alone (14dp, like the RN card).
            .shadow(
                elevation = DialogTokens.cardElevationDp.dp,
                shape = shape,
                clip = false,
            )
            .background(Ppipac.raised, shape)
            .border(DialogTokens.cardBorderWidthDp.dp, Ppipac.edge, shape)
            // Swallow taps on the card so they do not fall through to the
            // dismissible backdrop behind it.
            .pointerInput(Unit) {
                awaitPointerEventScope {
                    while (true) {
                        awaitPointerEvent()
                    }
                }
            }
            .semantics {
                isTraversalGroup = true
                paneTitle = dialog.title
            }
            .padding(DialogTokens.cardPaddingDp.dp),
        verticalArrangement = Arrangement.spacedBy(DialogTokens.cardGapDp.dp),
    ) {
        Column(
            verticalArrangement = Arrangement.spacedBy(DialogTokens.copyGapDp.dp),
        ) {
            Text(
                text = dialog.title,
                style = MaterialTheme.typography.headlineSmall.copy(
                    fontSize = Type.section,
                    lineHeight = Type.section * 1.25f,
                    letterSpacing = (-0.2).sp,
                    fontWeight = FontWeight.SemiBold,
                ),
                color = Ppipac.text,
                modifier = Modifier.semantics {
                    heading()
                    liveRegion = LiveRegionMode.Polite
                },
            )
            if (!dialog.message.isNullOrEmpty()) {
                Text(
                    text = dialog.message,
                    style = MaterialTheme.typography.bodyLarge.copy(
                        fontSize = Type.body,
                        lineHeight = Type.body * 1.45f,
                        fontWeight = FontWeight.Normal,
                    ),
                    color = Ppipac.muted,
                )
            }
        }
        DialogActions(
            actions = actions,
            onAction = { action -> onAction(dialog, action) },
        )
    }
}

@Composable
private fun DialogActions(
    actions: List<DialogAction>,
    onAction: (DialogAction) -> Unit,
) {
    if (actions.size <= 2) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(IntrinsicSize.Min),
            horizontalArrangement = Arrangement.spacedBy(DialogTokens.actionGapDp.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            actions.forEachIndexed { index, action ->
                key(index, action.label) {
                    DialogActionButton(
                        action = action,
                        onAction = onAction,
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxHeight(),
                    )
                }
            }
        }
    } else {
        Column(
            modifier = Modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(DialogTokens.actionGapDp.dp),
        ) {
            actions.forEachIndexed { index, action ->
                key(index, action.label) {
                    DialogActionButton(
                        action = action,
                        onAction = onAction,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }
    }
}

@Composable
private fun DialogActionButton(
    action: DialogAction,
    onAction: (DialogAction) -> Unit,
    modifier: Modifier = Modifier,
) {
    val tone = dialogTone(action)
    val shape = RoundedCornerShape(DialogTokens.actionRadiusDp.dp)
    val fill = when (tone) {
        DialogTone.Primary -> Ppipac.text
        DialogTone.Cancel, DialogTone.Danger -> Color.Transparent
    }
    val border = when (tone) {
        DialogTone.Primary -> Ppipac.text
        DialogTone.Cancel -> Ppipac.edge
        DialogTone.Danger -> Ppipac.danger
    }
    val ink = when (tone) {
        DialogTone.Primary -> Ppipac.ground
        DialogTone.Cancel -> Ppipac.text
        DialogTone.Danger -> Ppipac.danger
    }
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()

    Box(
        modifier = modifier
            .graphicsLayer { alpha = if (pressed) DialogTokens.pressedAlpha else 1f }
            .heightIn(min = DialogTokens.actionMinHeightDp.dp)
            .background(fill, shape)
            .border(DialogTokens.actionBorderWidthDp.dp, border, shape)
            .clickable(
                interactionSource = interaction,
                indication = null,
                role = Role.Button,
                onClick = { onAction(action) },
            )
            .padding(horizontal = DialogTokens.actionHorizontalPaddingDp.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = action.label,
            style = MaterialTheme.typography.bodyLarge.copy(
                fontSize = Type.body,
                lineHeight = Type.body * 1.3f,
                fontWeight = FontWeight.Medium,
            ),
            color = ink,
        )
    }
}
