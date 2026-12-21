package dev.ppipac.spike

import androidx.compose.ui.graphics.Color
import dev.ppipac.spike.data.DIALOG_DISMISS_LABEL
import dev.ppipac.spike.data.DIALOG_OK_LABEL
import dev.ppipac.spike.data.DialogAction
import dev.ppipac.spike.data.DialogEvent
import dev.ppipac.spike.data.DialogRequest
import dev.ppipac.spike.data.DialogTone
import dev.ppipac.spike.data.MarkAllReadAction
import dev.ppipac.spike.data.MarkAllReadDialog
import dev.ppipac.spike.data.dialogActions
import dev.ppipac.spike.data.dialogReducer
import dev.ppipac.spike.data.dialogTone
import dev.ppipac.spike.data.emptyDialogState
import dev.ppipac.spike.data.openOnceDialog
import dev.ppipac.spike.data.OPEN_ONCE_BODY
import dev.ppipac.spike.data.OPEN_ONCE_CANCEL
import dev.ppipac.spike.data.OPEN_ONCE_CONFIRM
import dev.ppipac.spike.data.OPEN_ONCE_TITLE
import dev.ppipac.spike.data.planMarkAllRead
import dev.ppipac.spike.data.pressDialogAction
import dev.ppipac.spike.data.toDialogRequest
import dev.ppipac.spike.ui.DialogHost
import dev.ppipac.spike.ui.DialogTokens
import dev.ppipac.spike.ui.Ppipac
import dev.ppipac.spike.ui.isReducedMotion
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** Independent rules tests for the shared in-app dialog (data/Dialog.kt). */
class DialogTest {

    private fun confirmDialog(
        title: String = "Delete this?",
        message: String? = "This cannot be undone.",
    ) = DialogRequest(
        title = title,
        message = message,
        actions = listOf(
            DialogAction("Cancel", cancel = true),
            DialogAction("Delete", destructive = true) {},
        ),
    )

    @Test
    fun firstShowBecomesCurrent() {
        val request = confirmDialog()
        val state = dialogReducer(emptyDialogState, DialogEvent.Show(request))
        assertSame(request, state.current)
        assertTrue(state.queue.isEmpty())
    }

    @Test
    fun showWhileAnotherIsVisibleQueuesInsteadOfReplacing() {
        val first = confirmDialog()
        val second = DialogRequest(title = "Saved", actions = emptyList())
        val state = dialogReducer(
            dialogReducer(emptyDialogState, DialogEvent.Show(first)),
            DialogEvent.Show(second),
        )
        assertSame(first, state.current)
        assertEquals(listOf(second), state.queue)
    }

    @Test
    fun queuedRequestsKeepFifoOrder() {
        val first = confirmDialog("First")
        val second = DialogRequest("Second")
        val third = DialogRequest("Third")
        var state = dialogReducer(emptyDialogState, DialogEvent.Show(first))
        state = dialogReducer(state, DialogEvent.Show(second))
        state = dialogReducer(state, DialogEvent.Show(third))
        assertSame(first, state.current)
        assertEquals(listOf(second, third), state.queue)
    }

    @Test
    fun dismissPromotesQueueHeadThenClears() {
        val first = confirmDialog("First")
        val second = DialogRequest("Second")
        val third = DialogRequest("Third")
        var state = dialogReducer(emptyDialogState, DialogEvent.Show(first))
        state = dialogReducer(state, DialogEvent.Show(second))
        state = dialogReducer(state, DialogEvent.Show(third))

        state = dialogReducer(state, DialogEvent.Dismiss)
        assertSame(second, state.current)
        assertEquals(listOf(third), state.queue)

        state = dialogReducer(state, DialogEvent.Dismiss)
        assertSame(third, state.current)
        assertTrue(state.queue.isEmpty())

        state = dialogReducer(state, DialogEvent.Dismiss)
        assertNull(state.current)
        assertTrue(state.queue.isEmpty())
        assertEquals(emptyDialogState, state)
    }

    @Test
    fun dismissOnEmptyStateIsNoOp() {
        val state = dialogReducer(emptyDialogState, DialogEvent.Dismiss)
        assertEquals(emptyDialogState, state)
        assertNull(state.current)
        assertTrue(state.queue.isEmpty())
    }

    @Test
    fun showAfterEverythingWasDismissedStartsAFreshDialog() {
        val first = confirmDialog("First")
        val second = DialogRequest("Second")
        var state = dialogReducer(emptyDialogState, DialogEvent.Show(first))
        state = dialogReducer(state, DialogEvent.Show(second))
        state = dialogReducer(state, DialogEvent.Dismiss)
        state = dialogReducer(state, DialogEvent.Dismiss)

        val third = DialogRequest("Third")
        state = dialogReducer(state, DialogEvent.Show(third))
        assertSame(third, state.current)
        assertTrue(state.queue.isEmpty())
    }

    @Test
    fun actionsKeepGivenOrderFlagsAndCallbacks() {
        val action = DialogAction("Delete", destructive = true) {}
        val request = DialogRequest(
            title = "Delete?",
            actions = listOf(DialogAction("Cancel", cancel = true), action),
        )
        assertSame(request.actions, dialogActions(request))
    }

    @Test
    fun emptyActionsFallBackToSingleQuietOk() {
        val action = DialogAction("Go", cancel = true)
        val request = DialogRequest(title = "Saved", actions = emptyList())

        val actions = dialogActions(request, okLabel = action.label)
        assertEquals(1, actions.size)
        assertEquals("Go", actions[0].label)
        assertTrue(actions[0].cancel)
        assertFalse(actions[0].destructive)
        assertNull(actions[0].onPress)

        val fallback = dialogActions(request)
        assertEquals(DIALOG_OK_LABEL, fallback.single().label)
        assertEquals("OK", fallback.single().label)
        assertEquals(DialogTone.Cancel, dialogTone(fallback.single()))
    }

    @Test
    fun tonePrecedenceIsDestructiveThenCancelThenPrimary() {
        assertEquals(DialogTone.Primary, dialogTone(DialogAction("Save")))
        assertEquals(DialogTone.Cancel, dialogTone(DialogAction("Keep", cancel = true)))
        assertEquals(DialogTone.Danger, dialogTone(DialogAction("Delete", destructive = true)))
        assertEquals(
            DialogTone.Danger,
            dialogTone(DialogAction("Both", destructive = true, cancel = true)),
        )
    }

    @Test
    fun pressingAnActionDismissesBeforeRunningItsCallback() {
        val host = DialogHost()
        val order = mutableListOf<String>()
        val action = DialogAction("Continue") {
            assertNull(host.state.current)
            order += "callback"
        }
        val request = DialogRequest(
            title = "Continue?",
            actions = listOf(action),
        )
        host.show(request)
        host.press(request, action)
        assertEquals(listOf("callback"), order)
        assertNull(host.state.current)
    }

    @Test
    fun pressingAnActionWithoutCallbackStillDismisses() {
        val host = DialogHost()
        val action = DialogAction("Cancel", cancel = true)
        val request = DialogRequest("Cancel?", actions = listOf(action))
        host.show(request)
        host.press(request, action)
        assertNull(host.state.current)
    }

    @Test
    fun callbackOpeningAnotherDialogSeesThePromotedQueue() {
        val host = DialogHost()
        val queued = DialogRequest("Queued")
        val opened = DialogRequest("Opened by callback")
        val first = DialogRequest(
            title = "First",
            actions = listOf(
                DialogAction("Open next") { host.show(opened) },
            ),
        )
        host.show(first)
        host.show(queued)
        host.press(first, first.actions.single())

        assertSame(queued, host.state.current)
        assertEquals(listOf(opened), host.state.queue)
    }

    @Test
    fun callbackOpeningADialogWithEmptyQueueShowsItImmediately() {
        val host = DialogHost()
        val opened = DialogRequest("Opened by callback")
        val first = DialogRequest(
            title = "First",
            actions = listOf(
                DialogAction("Open next") { host.show(opened) },
            ),
        )
        host.show(first)
        host.press(first, first.actions.single())

        assertSame(opened, host.state.current)
        assertTrue(host.state.queue.isEmpty())
    }

    @Test
    fun dialogHostShowsQueuesAndDismisses() {
        val host = DialogHost()
        val first = confirmDialog("First")
        val second = DialogRequest("Second")
        assertNull(host.state.current)

        host.show(first)
        assertSame(first, host.state.current)
        host.show(second)
        assertSame(first, host.state.current)
        assertEquals(listOf(second), host.state.queue)

        host.dismiss(first)
        assertSame(second, host.state.current)
        assertTrue(host.state.queue.isEmpty())
        host.dismiss(second)
        assertNull(host.state.current)
        assertEquals(emptyDialogState, host.state)
    }

    @Test
    fun doubleDismissPopsAtMostOneQueuedDialog() {
        val host = DialogHost()
        val first = confirmDialog("First")
        val second = DialogRequest("Second")
        val third = DialogRequest("Third")
        host.show(first)
        host.show(second)
        host.show(third)

        host.dismiss(first)
        host.dismiss(first)

        assertSame(second, host.state.current)
        assertEquals(listOf(third), host.state.queue)
    }

    @Test
    fun dismissIsIgnoredForAStaleOrEqualButDifferentRequest() {
        val host = DialogHost()
        val first = confirmDialog("First")
        val second = DialogRequest("Second")
        host.show(first)
        host.show(second)

        host.dismiss(first.copy())
        assertSame(first, host.state.current)
        assertEquals(listOf(second), host.state.queue)

        host.dismiss(second)
        assertSame(first, host.state.current)
        assertEquals(listOf(second), host.state.queue)
    }

    @Test
    fun doublePressRunsCallbackAtMostOnceAndPopsQueueOnce() {
        val host = DialogHost()
        var presses = 0
        val queued = DialogRequest("Queued")
        val action = DialogAction("Confirm") { presses++ }
        val first = DialogRequest("First", actions = listOf(action))
        host.show(first)
        host.show(queued)

        host.press(first, action)
        host.press(first, action)

        assertEquals(1, presses)
        assertSame(queued, host.state.current)
        assertTrue(host.state.queue.isEmpty())
    }

    @Test
    fun pressIsIgnoredForAnEqualButDifferentRequestInstance() {
        val host = DialogHost()
        var presses = 0
        val visible = DialogRequest(
            title = "Confirm",
            actions = listOf(DialogAction("OK") { presses++ }),
        )
        val clone = visible.copy()
        host.show(visible)

        host.press(clone, clone.actions.single())

        assertEquals(0, presses)
        assertSame(visible, host.state.current)
    }

    @Test
    fun pressIsIgnoredWhenNoDialogIsVisible() {
        val host = DialogHost()
        var presses = 0
        val action = DialogAction("OK") { presses++ }
        val stale = DialogRequest("Stale", actions = listOf(action))

        host.press(stale, action)

        assertEquals(0, presses)
        assertEquals(emptyDialogState, host.state)
    }

    @Test
    fun pressDialogActionReturnsNullForAStaleRequest() {
        val first = confirmDialog("First")
        val second = DialogRequest("Second")
        var state = dialogReducer(emptyDialogState, DialogEvent.Show(first))
        state = dialogReducer(state, DialogEvent.Show(second))
        state = dialogReducer(state, DialogEvent.Dismiss)

        assertNull(pressDialogAction(state, first, first.actions.last()))
        assertSame(second, state.current)
    }

    @Test
    fun pressDialogActionDismissesTheVisibleRequestAndKeepsItsCallback() {
        val first = confirmDialog("First")
        val second = DialogRequest("Second")
        var state = dialogReducer(emptyDialogState, DialogEvent.Show(first))
        state = dialogReducer(state, DialogEvent.Show(second))
        val action = DialogAction("Continue") {}

        val pressed = pressDialogAction(state, first, action)

        assertNotNull(pressed)
        assertSame(second, pressed!!.state.current)
        assertTrue(pressed.state.queue.isEmpty())
        assertSame(action.onPress, pressed.onPress)
    }

    @Test
    fun markAllReadPlanAdaptsToSharedDialogCopyAndActions() {
        var confirmed = 0
        val dialog = planMarkAllRead().toDialogRequest { confirmed++ }

        assertEquals("Mark all as read?", dialog.title)
        assertEquals(
            "This clears the unread count on every chat in ppipac. Nothing is marked read on the other side.",
            dialog.message,
        )
        assertEquals(listOf("Cancel", "Mark all read"), dialog.actions.map { it.label })
        val cancel = dialog.actions[0]
        val confirm = dialog.actions[1]
        assertTrue(cancel.cancel)
        assertNull(cancel.onPress)
        assertEquals(DialogTone.Cancel, dialogTone(cancel))
        assertFalse(confirm.cancel)
        assertFalse(confirm.destructive)
        assertEquals(DialogTone.Primary, dialogTone(confirm))

        assertEquals(0, confirmed)
        cancel.onPress?.invoke()
        assertEquals(0, confirmed)
        confirm.onPress?.invoke()
        assertEquals(1, confirmed)
    }

    @Test
    fun markAllReadAdapterWiresOnlyTheConfirmAction() {
        var confirmed = 0
        val dialog = MarkAllReadDialog(
            title = "T",
            message = "M",
            actions = listOf(
                MarkAllReadAction("Cancel", cancel = true),
                MarkAllReadAction("Confirm"),
                MarkAllReadAction("Confirm"),
                MarkAllReadAction("Extra"),
            ),
        ).toDialogRequest { confirmed++ }

        assertNull(dialog.actions[0].onPress)
        assertNotNull(dialog.actions[1].onPress)
        // Equal but distinct actions never inherit the confirm handler.
        assertNull(dialog.actions[2].onPress)
        assertNull(dialog.actions[3].onPress)
        dialog.actions.forEach { it.onPress?.invoke() }
        assertEquals(1, confirmed)
    }

    @Test
    fun viewOnceDialogUsesTheExactCopyAndConfirmsBeforeOpening() {
        var opened = 0
        val dialog = openOnceDialog { opened++ }

        assertEquals("Open this once?", OPEN_ONCE_TITLE)
        assertEquals(
            "View-once media can only be opened once. Screenshots cannot be prevented.",
            OPEN_ONCE_BODY,
        )
        assertEquals(OPEN_ONCE_TITLE, dialog.title)
        assertEquals(OPEN_ONCE_BODY, dialog.message)
        assertEquals(listOf(OPEN_ONCE_CANCEL, OPEN_ONCE_CONFIRM), dialog.actions.map { it.label })
        assertEquals(listOf("Cancel", "Open"), dialog.actions.map { it.label })

        val cancel = dialog.actions[0]
        val confirm = dialog.actions[1]
        assertTrue(cancel.cancel)
        assertNull(cancel.onPress)
        assertEquals(DialogTone.Cancel, dialogTone(cancel))
        assertFalse(confirm.cancel)
        assertFalse(confirm.destructive)
        assertEquals(DialogTone.Primary, dialogTone(confirm))

        assertEquals(0, opened)
        cancel.onPress?.invoke()
        assertEquals(0, opened)
        confirm.onPress?.invoke()
        assertEquals(1, opened)
    }

    @Test
    fun dialogTokensMatchTheRNSpec() {
        assertEquals(420, DialogTokens.maxWidthDp)
        assertEquals(24, DialogTokens.rootPaddingDp)
        assertEquals(24, DialogTokens.cardPaddingDp)
        assertEquals(1f, DialogTokens.cardBorderWidthDp)
        assertEquals(16, DialogTokens.cardRadiusDp)
        assertEquals(24, DialogTokens.cardGapDp)
        assertEquals(8, DialogTokens.copyGapDp)
        assertEquals(8, DialogTokens.actionGapDp)
        assertEquals(48, DialogTokens.actionMinHeightDp)
        assertEquals(16, DialogTokens.actionHorizontalPaddingDp)
        assertEquals(12, DialogTokens.actionRadiusDp)
        assertEquals(1f, DialogTokens.actionBorderWidthDp)
        assertEquals(0.42f, DialogTokens.backdropAlpha)
        assertEquals(0.78f, DialogTokens.pressedAlpha)
        assertEquals(0.96f, DialogTokens.enterScale)
        assertEquals(22f, DialogTokens.springDamping)
        assertEquals(300f, DialogTokens.springStiffness)
        assertEquals(0.8f, DialogTokens.springMass)
        assertEquals(14, DialogTokens.cardElevationDp)
        assertEquals(220, DialogTokens.backdropFadeMs)
        assertEquals(0.2f, DialogTokens.fadeEasingX1)
        assertEquals(0f, DialogTokens.fadeEasingY1)
        assertEquals(0.2f, DialogTokens.fadeEasingX2)
        assertEquals(1f, DialogTokens.fadeEasingY2)
    }

    @Test
    fun dialogPalettePinsTheProductionGraphiteEntries() {
        assertEquals(Color(0xFF26231F), Ppipac.raised)
        assertEquals(Color(0xFF4A4540), Ppipac.edge)
        assertEquals(Color(0xFFF2EDE4), Ppipac.text)
        assertEquals(Color(0xFF141312), Ppipac.ground)
        assertEquals(Color(0xFFA29C92), Ppipac.muted)
        assertEquals(Color(0xFFE8897D), Ppipac.danger)
    }

    @Test
    fun springTokensKeepTheRNResponseAfterMassNormalization() {
        val ratio = DialogTokens.springDampingRatio()
        val stiffness = DialogTokens.springStiffnessNormalized()
        assertEquals(0.71005f, ratio, 1e-5f)
        assertEquals(375f, stiffness, 1e-5f)
        assertTrue(ratio > 0f && ratio < 1f)
    }

    @Test
    fun reducedMotionHonoursAnimatorScaleAndSystemFlag() {
        assertFalse(isReducedMotion(animatorDurationScale = 1f, animatorsEnabled = true))
        assertFalse(isReducedMotion(animatorDurationScale = 0.5f, animatorsEnabled = true))
        assertTrue(isReducedMotion(animatorDurationScale = 0f, animatorsEnabled = true))
        assertTrue(isReducedMotion(animatorDurationScale = 1f, animatorsEnabled = false))
    }

    @Test
    fun dialogConstantsUseTheEnglishCopy() {
        assertEquals("Dismiss dialog", DIALOG_DISMISS_LABEL)
        assertEquals("OK", DIALOG_OK_LABEL)
    }
}
