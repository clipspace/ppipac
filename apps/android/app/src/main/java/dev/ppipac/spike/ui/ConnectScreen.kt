package dev.ppipac.spike.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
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
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * Screen 1: server, username, password. The password is also the vault secret
 * for encrypted accounts, exactly like the Expo client: `POST /auth/login`, then
 * Argon2id + XChaCha20-Poly1305 locally, then `POST /auth/unlock`.
 */
@Composable
fun ConnectScreen(
    state: UiState,
    onConnect: (server: String, username: String, password: String) -> Unit,
    onLookAround: () -> Unit,
    onToggleHud: () -> Unit,
    showHud: Boolean,
    modifier: Modifier = Modifier,
) {
    var server by remember { mutableStateOf(state.server) }
    var username by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    // A new failure starts folded, exactly like `detailsOpen` in login.tsx.
    var detailsOpen by remember(state.failureDetails) { mutableStateOf(false) }
    val focus = LocalFocusManager.current
    val insets by rememberInsets()

    fun submit() {
        focus.clearFocus()
        onConnect(server, username, password)
    }

    Box(modifier = modifier.fillMaxSize()) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 24.dp, vertical = 24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Spacer(Modifier.height(28.dp))

            Text(
                text = "ppipac",
                style = MaterialTheme.typography.displayLarge,
                color = Ppipac.text,
                modifier = Modifier.pointerInput(Unit) {
                    detectTapGestures(onLongPress = { onToggleHud() })
                },
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier
                        .width(22.dp)
                        .height(2.dp)
                        .background(Ppipac.accent),
                )
                Text(
                    text = "  native spike · Kotlin + Compose",
                    style = MaterialTheme.typography.labelSmall,
                    color = Ppipac.muted,
                )
            }

            Spacer(Modifier.height(18.dp))

            Field(
                value = server,
                onValueChange = { server = it },
                label = "Server",
                hint = "https://ppipac.solta.tech",
                keyboard = KeyboardType.Uri,
                imeAction = ImeAction.Next,
                onDone = {},
            )
            Field(
                value = username,
                onValueChange = { username = it },
                label = "Username",
                hint = "",
                keyboard = KeyboardType.Text,
                imeAction = ImeAction.Next,
                onDone = {},
            )
            Field(
                value = password,
                onValueChange = { password = it },
                label = "Password",
                hint = "also opens the vault",
                keyboard = KeyboardType.Password,
                imeAction = ImeAction.Done,
                onDone = { submit() },
                secret = true,
            )

            Spacer(Modifier.height(4.dp))

            state.failure?.let { message ->
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    NoticeLine(text = message, offline = false)
                    state.failureDetails?.let { details ->
                        TextButton(
                            onClick = { detailsOpen = !detailsOpen },
                            colors = ButtonDefaults.textButtonColors(contentColor = Ppipac.muted),
                            contentPadding = PaddingValues(horizontal = 0.dp, vertical = 0.dp),
                            modifier = Modifier.height(36.dp),
                        ) {
                            Text(
                                text = if (detailsOpen) "Hide details" else "Details",
                                style = MaterialTheme.typography.labelLarge,
                            )
                        }
                        if (detailsOpen) {
                            Text(
                                text = details,
                                style = MaterialTheme.typography.labelSmall,
                                color = Ppipac.muted,
                                modifier = Modifier.padding(start = 12.dp),
                            )
                        }
                    }
                }
            }

            Button(
                onClick = { submit() },
                enabled = !state.busy && username.isNotBlank() && password.isNotEmpty(),
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = Ppipac.accent,
                    contentColor = Ppipac.accentInk,
                    disabledContainerColor = Ppipac.raised,
                    disabledContentColor = Ppipac.muted,
                ),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(52.dp),
            ) {
                if (state.busy) {
                    CircularProgressIndicator(
                        modifier = Modifier.height(18.dp).width(18.dp),
                        color = Ppipac.accentInk,
                        trackColor = Ppipac.accent.copy(alpha = 0.35f),
                        strokeWidth = 2.dp,
                    )
                } else {
                    Text("Sign in", style = MaterialTheme.typography.labelLarge)
                }
            }

            // The step label and its thin rule, below the button as login.tsx.
            if (state.busy) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        text = signInStepLabel(state.signInStep),
                        style = MaterialTheme.typography.bodySmall,
                        color = Ppipac.muted,
                    )
                    SignInProgressBar(value = signInStepProgress(state.signInStep))
                }
            }

            TextButton(
                onClick = onLookAround,
                colors = ButtonDefaults.textButtonColors(contentColor = Ppipac.mutedStrong),
                modifier = Modifier.align(Alignment.CenterHorizontally),
            ) {
                Text("Look around without a server", style = MaterialTheme.typography.labelLarge)
            }

            Spacer(Modifier.height(10.dp))
            Text(
                text = "Text only, one account, token kept in memory. Signed-in chats are read " +
                    "from the same server the Expo app uses.",
                style = MaterialTheme.typography.bodySmall,
                color = Ppipac.muted,
            )
            state.vaultMs?.let { millis ->
                Text(
                    text = "vault opened in $millis ms (Argon2id, on a background thread)",
                    style = MaterialTheme.typography.labelSmall,
                    color = Ppipac.success,
                )
            }
        }

        if (showHud) {
            InsetsHud(
                snapshot = insets,
                composerBottom = 0.dp,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .statusBarsPadding(),
            )
        }
    }
}

@Composable
private fun Field(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    hint: String,
    keyboard: KeyboardType,
    imeAction: ImeAction,
    onDone: () -> Unit,
    secret: Boolean = false,
) {
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        label = { Text(label, style = MaterialTheme.typography.bodySmall) },
        placeholder = {
            if (hint.isNotEmpty()) {
                Text(hint, style = MaterialTheme.typography.bodySmall, color = Ppipac.edge)
            }
        },
        singleLine = true,
        shape = RoundedCornerShape(12.dp),
        textStyle = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.Normal),
        visualTransformation = if (secret) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
        keyboardOptions = KeyboardOptions(keyboardType = keyboard, imeAction = imeAction),
        keyboardActions = KeyboardActions(onDone = { onDone() }),
        colors = OutlinedTextFieldDefaults.colors(
            focusedTextColor = Ppipac.text,
            unfocusedTextColor = Ppipac.text,
            focusedContainerColor = Ppipac.bubbleIn,
            unfocusedContainerColor = Ppipac.bubbleIn,
            focusedBorderColor = Ppipac.accent,
            unfocusedBorderColor = Ppipac.ruleStrong,
            focusedLabelColor = Ppipac.accent,
            unfocusedLabelColor = Ppipac.muted,
            cursorColor = Ppipac.accent,
        ),
        modifier = Modifier.fillMaxWidth(),
    )
}

/**
 * The sign-in step's thin rule, from `components/ui/progress-bar.tsx`: 3 dp
 * high, `ruleStrong` track, signal fill, animated between values instead of
 * jumping (`motion.duration.base`). The drifting sheen is decoration and is
 * not mirrored; the port has no reduced-motion source to gate it on.
 */
@Composable
private fun SignInProgressBar(value: Float, modifier: Modifier = Modifier) {
    val fraction by animateFloatAsState(
        targetValue = value.coerceIn(0f, 1f),
        animationSpec = tween(220),
        label = "sign-in-progress",
    )
    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(3.dp)
            .clip(RoundedCornerShape(1.5.dp))
            .background(Ppipac.ruleStrong),
    ) {
        Box(
            Modifier
                .fillMaxWidth(fraction)
                .fillMaxHeight()
                .background(Ppipac.accent),
        )
    }
}
