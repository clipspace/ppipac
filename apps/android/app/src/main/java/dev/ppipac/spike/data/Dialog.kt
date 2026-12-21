package dev.ppipac.spike.data

/**
 * Model and pure decisions for the app's in-place alert dialog, following
 * `lib/dialog.ts` in the RN client.
 *
 * The dialog keeps a small FIFO of requests: a callback may open a second
 * dialog while the first is still visible, and that second request waits its
 * turn rather than replacing the first. Dismissing advances the queue.
 */

/** One button on a dialog. [onPress] runs after the dialog has dismissed. */
data class DialogAction(
    val label: String,
    /** Paint the destructive/danger tone for deletes, sign-out and similar steps. */
    val destructive: Boolean = false,
    /** Quiet tone: dismissing via backdrop or back has the same effect as pressing it. */
    val cancel: Boolean = false,
    val onPress: (() -> Unit)? = null,
)

/** A dialog to display: title, optional supporting copy, and 0..N actions. */
data class DialogRequest(
    val title: String,
    val message: String? = null,
    /** Drawn in list order. An empty list gets the single OK fallback action. */
    val actions: List<DialogAction> = emptyList(),
)

/** The visible request plus FIFO requests waiting behind it. */
data class DialogState(
    val current: DialogRequest? = null,
    val queue: List<DialogRequest> = emptyList(),
)

val emptyDialogState: DialogState = DialogState()

sealed interface DialogEvent {
    data class Show(val dialog: DialogRequest) : DialogEvent

    data object Dismiss : DialogEvent
}

fun dialogReducer(state: DialogState, event: DialogEvent): DialogState = when (event) {
    is DialogEvent.Show ->
        if (state.current != null) {
            state.copy(queue = state.queue + event.dialog)
        } else {
            state.copy(current = event.dialog)
        }

    DialogEvent.Dismiss -> DialogState(
        current = state.queue.firstOrNull(),
        queue = if (state.queue.isEmpty()) emptyList() else state.queue.drop(1),
    )
}

/** The English fallback label for a dialog with no actions (`common.ok`). */
const val DIALOG_OK_LABEL = "OK"

/** The accessibility label on the backdrop (`a11y.dismissDialog`). */
const val DIALOG_DISMISS_LABEL = "Dismiss dialog"

/** The rendered actions: the request's own list, or one quiet OK fallback. */
fun dialogActions(dialog: DialogRequest, okLabel: String = DIALOG_OK_LABEL): List<DialogAction> =
    if (dialog.actions.isNotEmpty()) {
        dialog.actions
    } else {
        listOf(DialogAction(label = okLabel, cancel = true))
    }

enum class DialogTone { Cancel, Danger, Primary }

/** Tone precedence: destructive overrides cancel, cancel overrides primary. */
fun dialogTone(action: DialogAction): DialogTone = when {
    action.destructive -> DialogTone.Danger
    action.cancel -> DialogTone.Cancel
    else -> DialogTone.Primary
}

/** The outcome of a valid press: dismissal already applied, callback ready to run. */
data class DialogPress(val state: DialogState, val onPress: (() -> Unit)?)

/**
 * Run an action from the dialog UI against [request]. Returns null unless
 * [request] is still the visible dialog in [state] by identity, so a fast
 * double tap cannot fire the callback twice or pop the queue twice. The
 * returned state dismisses [request] before the caller invokes the callback,
 * so a callback that opens another dialog observes the already-promoted queue.
 */
fun pressDialogAction(
    state: DialogState,
    request: DialogRequest,
    action: DialogAction,
): DialogPress? {
    if (state.current !== request) return null
    return DialogPress(
        state = dialogReducer(state, DialogEvent.Dismiss),
        onPress = action.onPress,
    )
}
