package dev.ppipac.spike.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.ppipac.spike.data.PollCreate
import dev.ppipac.spike.data.PollDraft
import dev.ppipac.spike.data.PollDraftCheck
import dev.ppipac.spike.data.PollExpiryChoice
import dev.ppipac.spike.data.createPollErrorMessage
import dev.ppipac.spike.data.expiryIso
import dev.ppipac.spike.data.pollComposerPresentation
import dev.ppipac.spike.data.pollExpiryChoices
import dev.ppipac.spike.data.validatePollDraft
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * The poll composer sheet, `components/poll-composer.tsx`: question, two to
 * ten options, multiple-choice, audience and (where the wire carries it)
 * expiry. The rules are in [dev.ppipac.spike.data.validatePollDraft] and
 * [dev.ppipac.spike.data.pollComposerPresentation]; this file only draws them
 * and owns the transient field state, like the RN component.
 *
 * [nativePolls] is the server's native/local decision; the caller stands in
 * for `Chat.native_polls` until the chat row parses it (row 43).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PollComposerSheet(
    source: String?,
    nativePolls: Boolean,
    onClose: () -> Unit,
    onSubmit: suspend (PollCreate) -> Unit,
) {
    val view = remember(source, nativePolls) { pollComposerPresentation(nativePolls, source) }
    var question by remember { mutableStateOf("") }
    var options by remember { mutableStateOf(listOf("", "")) }
    var multiple by remember { mutableStateOf(false) }
    var anonymous by remember { mutableStateOf(view.defaultAnonymous) }
    var expiry by remember { mutableStateOf(PollExpiryChoice.None) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var focusOption by remember { mutableStateOf<Int?>(null) }
    val questionFocus = remember { FocusRequester() }
    val optionFocus = remember { FocusRequester() }
    val scope = rememberCoroutineScope()
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    LaunchedEffect(Unit) { questionFocus.requestFocus() }
    LaunchedEffect(focusOption) {
        if (focusOption != null) optionFocus.requestFocus()
    }

    fun submit() {
        if (busy) return
        when (val check = validatePollDraft(PollDraft(question, options, multiple, anonymous, expiry))) {
            is PollDraftCheck.Invalid -> error = check.error
            is PollDraftCheck.Valid -> {
                busy = true
                error = null
                scope.launch {
                    try {
                        onSubmit(
                            PollCreate(
                                question = check.question,
                                options = check.options,
                                multiple = multiple,
                                anonymous = anonymous,
                                expiresAt = expiryIso(expiry),
                            ),
                        )
                        onClose()
                    } catch (cause: CancellationException) {
                        throw cause
                    } catch (cause: Exception) {
                        error = createPollErrorMessage(cause)
                    } finally {
                        busy = false
                    }
                }
            }
        }
    }

    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = sheetState,
        containerColor = Ppipac.surface,
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .imePadding()
                .padding(horizontal = 16.dp)
                .padding(bottom = 24.dp),
        ) {
            Row(verticalAlignment = Alignment.Top) {
                Column(Modifier.weight(1f)) {
                    Text(
                        text = "New poll",
                        style = MaterialTheme.typography.headlineSmall.copy(fontSize = 20.sp),
                        color = Ppipac.text,
                    )
                    Text(
                        text = view.subtitle,
                        style = MaterialTheme.typography.labelSmall,
                        color = Ppipac.mutedStrong,
                    )
                }
                TextButton(onClick = onClose) {
                    Text("Cancel", color = Ppipac.mutedStrong)
                }
            }
            error?.let { message ->
                Text(
                    text = message,
                    style = MaterialTheme.typography.bodySmall,
                    color = Ppipac.danger,
                    modifier = Modifier.padding(top = 4.dp, bottom = 8.dp),
                )
            }
            HorizontalDivider(color = Ppipac.rule, modifier = Modifier.padding(vertical = 8.dp))

            Column(
                Modifier
                    .weight(1f, fill = false)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                PollTextField(
                    label = "Question",
                    value = question,
                    onValueChange = { question = it },
                    placeholder = "What should the group decide?",
                    maxLength = 500,
                    multiline = true,
                    editable = !busy,
                    focusRequester = questionFocus,
                )

                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        text = "Options · 2 to 10",
                        style = MaterialTheme.typography.labelSmall,
                        color = Ppipac.mutedStrong,
                    )
                    options.forEachIndexed { index, option ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                text = "${index + 1}.",
                                style = MaterialTheme.typography.bodyMedium,
                                color = Ppipac.mutedStrong,
                                textAlign = TextAlign.End,
                                modifier = Modifier.width(20.dp),
                            )
                            Spacer(Modifier.width(8.dp))
                            PollTextField(
                                value = option,
                                onValueChange = { value ->
                                    options = options.mapIndexed { i, item ->
                                        if (i == index) value else item
                                    }
                                },
                                placeholder = if (index == 0) "First option" else "Another option",
                                maxLength = 200,
                                editable = !busy,
                                semanticsLabel = "Option ${index + 1}",
                                focusRequester = if (focusOption == index) optionFocus else null,
                                modifier = Modifier.weight(1f),
                            )
                            if (options.size > 2) {
                                IconButton(
                                    onClick = {
                                        focusOption = null
                                        options = options.filterIndexed { i, _ -> i != index }
                                    },
                                    enabled = !busy,
                                ) {
                                    Icon(
                                        Icons.Filled.Close,
                                        contentDescription = "Remove option ${index + 1}",
                                        tint = Ppipac.mutedStrong,
                                        modifier = Modifier.size(16.dp),
                                    )
                                }
                            } else {
                                Spacer(Modifier.width(48.dp))
                            }
                        }
                    }
                    if (options.size < 10) {
                        TextButton(
                            onClick = {
                                focusOption = options.size
                                options = options + ""
                            },
                        ) {
                            Text("Add option", color = Ppipac.mutedStrong)
                        }
                    }
                }

                HorizontalDivider(color = Ppipac.rule)

                PollCheck(
                    label = "Allow multiple choices",
                    checked = multiple,
                    onChange = { multiple = it },
                )

                if (view.showAudienceOptions) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(
                            text = "Who can see votes",
                            style = MaterialTheme.typography.labelSmall,
                            color = Ppipac.mutedStrong,
                        )
                        PollChips {
                            PollChip(
                                label = "Visible to everyone",
                                active = !anonymous,
                                onClick = { anonymous = false },
                            )
                            PollChip(
                                label = "Anonymous",
                                active = anonymous,
                                onClick = { anonymous = true },
                            )
                        }
                        Text(
                            text = if (anonymous) {
                                "Votes are hidden from everyone, including you."
                            } else {
                                "Everyone can see who voted for what."
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = Ppipac.mutedStrong,
                        )
                    }
                }

                if (view.showExpiryOptions) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(
                            text = "Closes",
                            style = MaterialTheme.typography.labelSmall,
                            color = Ppipac.mutedStrong,
                        )
                        PollChips {
                            pollExpiryChoices.forEach { choice ->
                                PollChip(
                                    label = choice.label,
                                    active = expiry == choice,
                                    onClick = { expiry = choice },
                                )
                            }
                        }
                    }
                }

                Text(
                    text = view.note,
                    style = MaterialTheme.typography.bodySmall,
                    color = Ppipac.mutedStrong,
                )
            }

            Spacer(Modifier.height(12.dp))
            Button(
                onClick = ::submit,
                enabled = !busy,
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = Ppipac.accent,
                    contentColor = Ppipac.accentInk,
                ),
                modifier = Modifier.fillMaxWidth().height(48.dp),
            ) {
                if (busy) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(18.dp),
                        strokeWidth = 2.dp,
                        color = Ppipac.accentInk,
                    )
                } else {
                    Text("Create poll", style = MaterialTheme.typography.labelLarge)
                }
            }
        }
    }
}

@Composable
private fun PollTextField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    maxLength: Int,
    modifier: Modifier = Modifier,
    label: String? = null,
    multiline: Boolean = false,
    editable: Boolean = true,
    semanticsLabel: String? = null,
    focusRequester: FocusRequester? = null,
) {
    Column(modifier) {
        if (label != null) {
            Text(
                text = label,
                style = MaterialTheme.typography.labelSmall,
                color = Ppipac.mutedStrong,
            )
        }
        BasicTextField(
            value = value,
            onValueChange = { onValueChange(it.take(maxLength)) },
            enabled = editable,
            textStyle = MaterialTheme.typography.bodyLarge.copy(color = Ppipac.text),
            cursorBrush = SolidColor(Ppipac.accent),
            singleLine = !multiline,
            maxLines = if (multiline) 6 else 1,
            keyboardOptions = KeyboardOptions(
                capitalization = androidx.compose.ui.text.input.KeyboardCapitalization.Sentences,
            ),
            modifier = Modifier
                .fillMaxWidth()
                .then(if (focusRequester != null) Modifier.focusRequester(focusRequester) else Modifier)
                .then(
                    if (semanticsLabel != null) {
                        Modifier.semantics { contentDescription = semanticsLabel }
                    } else {
                        Modifier
                    },
                ),
            decorationBox = { inner ->
                Box(
                    Modifier.heightIn(min = 40.dp),
                    contentAlignment = if (multiline) Alignment.TopStart else Alignment.CenterStart,
                ) {
                    if (value.isEmpty()) {
                        Text(
                            text = placeholder,
                            style = MaterialTheme.typography.bodyLarge,
                            color = Ppipac.edge,
                        )
                    }
                    inner()
                }
            },
        )
        HorizontalDivider(color = Ppipac.edge, modifier = Modifier.padding(top = 6.dp))
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PollChips(content: @Composable () -> Unit) {
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) { content() }
}

@Composable
private fun PollChip(
    label: String,
    active: Boolean,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(percent = 50)
    Box(
        modifier = Modifier
            .background(if (active) Ppipac.text else Color.Transparent, shape)
            .border(1.dp, if (active) Ppipac.text else Ppipac.edge, shape)
            .selectable(
                selected = active,
                role = Role.RadioButton,
                onClick = onClick,
            )
            .padding(horizontal = 10.dp, vertical = 7.dp),
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = if (active) Ppipac.ground else Ppipac.text,
        )
    }
}

@Composable
private fun PollCheck(
    label: String,
    checked: Boolean,
    onChange: (Boolean) -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 44.dp)
            .selectable(
                selected = checked,
                role = Role.Checkbox,
                onClick = { onChange(!checked) },
            ),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        Box(
            modifier = Modifier
                .size(16.dp)
                .background(
                    if (checked) Ppipac.text else Color.Transparent,
                    RoundedCornerShape(6.dp),
                )
                .border(1.dp, if (checked) Ppipac.text else Ppipac.edge, RoundedCornerShape(6.dp)),
            contentAlignment = Alignment.Center,
        ) {
            if (checked) {
                Icon(
                    Icons.Filled.Check,
                    contentDescription = null,
                    tint = Ppipac.ground,
                    modifier = Modifier.size(11.dp),
                )
            }
        }
        Text(
            text = label,
            style = MaterialTheme.typography.bodyLarge,
            color = Ppipac.text,
        )
    }
}
