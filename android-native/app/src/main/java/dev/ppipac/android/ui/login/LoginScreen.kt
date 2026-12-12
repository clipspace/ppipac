//Co-created by ai DeepSeek V4.1 Flash 1017
package dev.ppipac.android.ui.login

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import dev.ppipac.android.ui.components.Hairline
import dev.ppipac.android.ui.theme.PpipacPalette

@Composable
fun LoginScreen(
    initialServerUrl: String,
    error: String?,
    busy: Boolean,
    onSignIn: (serverUrl: String, username: String, password: String) -> Unit,
) {
    var serverUrl by rememberSaveable { mutableStateOf(initialServerUrl) }
    var username by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    var revealPassword by rememberSaveable { mutableStateOf(false) }
    var localError by rememberSaveable { mutableStateOf<String?>(null) }
    val focus = LocalFocusManager.current

    fun submit() {
        localError = when {
            serverUrl.isBlank() -> "Enter the address of your ppipac server."
            username.isBlank() -> "Enter your username."
            password.isEmpty() -> "Enter your password."
            else -> null
        }
        if (localError == null) {
            focus.clearFocus()
            onSignIn(serverUrl, username, password)
        }
    }

    Surface(color = PpipacPalette.ground, modifier = Modifier.fillMaxSize()) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .systemBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 24.dp, vertical = 28.dp),
        ) {
            Row(verticalAlignment = Alignment.Bottom) {
                Text(
                    text = "ppipac",
                    style = MaterialTheme.typography.displayLarge,
                    color = PpipacPalette.text,
                )
                Spacer(Modifier.width(10.dp))
                Box(
                    Modifier
                        .padding(bottom = 9.dp)
                        .size(8.dp)
                        .clip(CircleShape)
                        .background(PpipacPalette.accent),
                )
            }
            Spacer(Modifier.height(6.dp))
            Text(
                text = "A quiet inbox on your own server.",
                style = MaterialTheme.typography.bodyMedium,
                color = PpipacPalette.muted,
            )
            Spacer(Modifier.height(30.dp))
            Hairline()
            Spacer(Modifier.height(26.dp))

            Text(
                text = "Sign in",
                style = MaterialTheme.typography.headlineMedium,
                color = PpipacPalette.text,
            )
            Spacer(Modifier.height(18.dp))

            PpipacField(
                value = serverUrl,
                onValueChange = { serverUrl = it },
                label = "Server",
                placeholder = "https://ppipac.example.org",
                keyboardType = KeyboardType.Uri,
                imeAction = ImeAction.Next,
                enabled = !busy,
            )
            Spacer(Modifier.height(12.dp))
            PpipacField(
                value = username,
                onValueChange = { username = it },
                label = "Username",
                placeholder = "your name",
                keyboardType = KeyboardType.Text,
                imeAction = ImeAction.Next,
                enabled = !busy,
            )
            Spacer(Modifier.height(12.dp))
            PpipacField(
                value = password,
                onValueChange = { password = it },
                label = "Password",
                placeholder = "account password",
                keyboardType = KeyboardType.Password,
                imeAction = ImeAction.Done,
                enabled = !busy,
                visualTransformation = if (revealPassword) {
                    VisualTransformation.None
                } else {
                    PasswordVisualTransformation()
                },
                trailing = {
                    TextButton(onClick = { revealPassword = !revealPassword }) {
                        Text(
                            text = if (revealPassword) "Hide" else "Show",
                            style = MaterialTheme.typography.labelMedium,
                            color = PpipacPalette.muted,
                        )
                    }
                },
                onDone = ::submit,
            )

            val shownError = localError ?: error
            if (shownError != null) {
                Spacer(Modifier.height(14.dp))
                Text(
                    text = shownError,
                    style = MaterialTheme.typography.bodySmall,
                    color = PpipacPalette.danger,
                )
            }

            Spacer(Modifier.height(22.dp))
            Button(
                onClick = ::submit,
                enabled = !busy,
                shape = MaterialTheme.shapes.medium,
                colors = ButtonDefaults.buttonColors(
                    containerColor = PpipacPalette.accent,
                    contentColor = PpipacPalette.accentInk,
                    disabledContainerColor = PpipacPalette.accentDim,
                    disabledContentColor = PpipacPalette.accentInk,
                ),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(50.dp),
            ) {
                if (busy) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(18.dp),
                        strokeWidth = 2.dp,
                        color = PpipacPalette.accentInk,
                    )
                } else {
                    Text("Sign in", style = MaterialTheme.typography.labelLarge)
                }
            }

            Spacer(Modifier.height(26.dp))
            Text(
                text = "The vault key is derived on this device with Argon2id. " +
                    "ppipac encrypts data at rest; it is not end-to-end encrypted.",
                style = MaterialTheme.typography.bodySmall,
                color = PpipacPalette.muted,
            )
        }
    }
}

@Composable
fun PpipacField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    placeholder: String,
    keyboardType: KeyboardType,
    imeAction: ImeAction,
    enabled: Boolean,
    modifier: Modifier = Modifier,
    visualTransformation: VisualTransformation = VisualTransformation.None,
    trailing: (@Composable () -> Unit)? = null,
    onDone: (() -> Unit)? = null,
) {
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        label = { Text(label) },
        placeholder = { Text(placeholder, color = PpipacPalette.edge) },
        singleLine = true,
        enabled = enabled,
        visualTransformation = visualTransformation,
        keyboardOptions = KeyboardOptions(
            keyboardType = keyboardType,
            imeAction = imeAction,
        ),
        keyboardActions = KeyboardActions(onDone = { onDone?.invoke() }),
        trailingIcon = trailing,
        shape = MaterialTheme.shapes.medium,
        colors = OutlinedTextFieldDefaults.colors(
            focusedTextColor = PpipacPalette.text,
            unfocusedTextColor = PpipacPalette.text,
            disabledTextColor = PpipacPalette.muted,
            focusedBorderColor = PpipacPalette.accent,
            unfocusedBorderColor = PpipacPalette.edge,
            disabledBorderColor = PpipacPalette.ruleStrong,
            cursorColor = PpipacPalette.accent,
            focusedLabelColor = PpipacPalette.accent,
            unfocusedLabelColor = PpipacPalette.muted,
            focusedContainerColor = PpipacPalette.surface,
            unfocusedContainerColor = PpipacPalette.surface,
        ),
        modifier = modifier.fillMaxWidth(),
    )
}

@Composable
fun UnlockScreen(
    username: String,
    secretKind: String,
    error: String?,
    busy: Boolean,
    onUnlock: (String) -> Unit,
    onSignOut: () -> Unit,
) {
    var secret by rememberSaveable { mutableStateOf("") }
    var localError by rememberSaveable { mutableStateOf<String?>(null) }
    val focus = LocalFocusManager.current
    val label = if (secretKind == "password") "Account password" else "Vault PIN"

    fun submit() {
        if (secret.isEmpty()) {
            localError = "Enter the $label."
            return
        }
        localError = null
        focus.clearFocus()
        onUnlock(secret)
    }

    Surface(color = PpipacPalette.ground, modifier = Modifier.fillMaxSize()) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .systemBarsPadding()
                .imePadding()
                .padding(horizontal = 24.dp),
            verticalArrangement = Arrangement.Center,
        ) {
            Row(verticalAlignment = Alignment.Bottom) {
                Text("Vault locked", style = MaterialTheme.typography.headlineMedium)
                Spacer(Modifier.width(10.dp))
                Box(
                    Modifier
                        .padding(bottom = 7.dp)
                        .size(7.dp)
                        .clip(CircleShape)
                        .background(PpipacPalette.accent),
                )
            }
            Spacer(Modifier.height(8.dp))
            Text(
                text = "Signed in as $username. The $label opens the vault on this device.",
                style = MaterialTheme.typography.bodyMedium,
                color = PpipacPalette.muted,
            )
            Spacer(Modifier.height(22.dp))
            PpipacField(
                value = secret,
                onValueChange = { secret = it },
                label = label,
                placeholder = if (secretKind == "password") "your password" else "your PIN",
                keyboardType = KeyboardType.Password,
                imeAction = ImeAction.Done,
                enabled = !busy,
                visualTransformation = PasswordVisualTransformation(),
                onDone = ::submit,
            )
            val shownError = localError ?: error
            if (shownError != null) {
                Spacer(Modifier.height(12.dp))
                Text(shownError, style = MaterialTheme.typography.bodySmall, color = PpipacPalette.danger)
            }
            Spacer(Modifier.height(20.dp))
            Button(
                onClick = ::submit,
                enabled = !busy,
                shape = MaterialTheme.shapes.medium,
                colors = ButtonDefaults.buttonColors(
                    containerColor = PpipacPalette.accent,
                    contentColor = PpipacPalette.accentInk,
                ),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(50.dp),
            ) {
                if (busy) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(18.dp),
                        strokeWidth = 2.dp,
                        color = PpipacPalette.accentInk,
                    )
                } else {
                    Text("Unlock", style = MaterialTheme.typography.labelLarge)
                }
            }
            Spacer(Modifier.height(10.dp))
            TextButton(onClick = onSignOut, modifier = Modifier.fillMaxWidth()) {
                Text("Sign out", color = PpipacPalette.muted)
            }
        }
    }
}
