package dev.orbit.showcase.ui.components

import androidx.compose.runtime.Composable

/** Orbit modal dialog (surface r24 e2, scrim, trap focus via Dialog). */
@Composable
fun OrbitModal(
    title: String,
    body: String,
    confirmLabel: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
    dismissLabel: String = "Cancel",
    destructive: Boolean = false,
) = OrbitDialog(
    title = title, body = body, confirmLabel = confirmLabel, onConfirm = onConfirm,
    onDismiss = onDismiss, dismissLabel = dismissLabel, destructive = destructive,
)
