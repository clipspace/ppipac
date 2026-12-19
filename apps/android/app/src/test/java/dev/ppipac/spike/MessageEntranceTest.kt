package dev.ppipac.spike

import dev.ppipac.spike.ui.EntranceMessage
import dev.ppipac.spike.ui.FRESH_WINDOW_MS
import dev.ppipac.spike.ui.MESSAGE_ENTRANCE_SCALE_FROM
import dev.ppipac.spike.ui.MessageEntranceState
import dev.ppipac.spike.ui.createEntranceState
import dev.ppipac.spike.ui.messageEntranceScale
import dev.ppipac.spike.ui.planMessageEntrance
import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The list-level bubble entrance rules from `lib/message-entrance.ts`. */
class MessageEntranceTest {

    private val now = Instant.parse("2026-12-15T10:00:00Z").toEpochMilli()

    private fun stamp(offsetMs: Long = 0): String =
        Instant.ofEpochMilli(now + offsetMs).toString()

    private fun msg(
        id: String,
        offsetMs: Long = 0,
        direction: String = "incoming",
    ): EntranceMessage = EntranceMessage(id, stamp(offsetMs), direction)

    private fun baseline(vararg messages: EntranceMessage): MessageEntranceState =
        planMessageEntrance(createEntranceState(), messages.toList(), now).state

    @Test
    fun `the first non-empty snapshot is a baseline and animates nothing`() {
        val plan = planMessageEntrance(
            createEntranceState(),
            listOf(msg("a", -10_000), msg("b", -5_000)),
            now,
        )
        assertTrue(plan.animate.isEmpty())
        assertTrue(plan.state.primed)
        assertEquals(setOf("a", "b"), plan.state.seen)
        assertEquals(now - 10_000L, plan.state.oldestAt)
    }

    @Test
    fun `an empty snapshot keeps the state so an empty list cannot reprime`() {
        val empty = planMessageEntrance(createEntranceState(), emptyList(), now)
        assertTrue(empty.animate.isEmpty())
        assertFalse(empty.state.primed)
        assertNull(empty.state.oldestAt)

        val primed = baseline(msg("a", -10_000))
        val afterEmpty = planMessageEntrance(primed, emptyList(), now)
        assertTrue(afterEmpty.animate.isEmpty())
        assertTrue(afterEmpty.state.primed)
        assertEquals(setOf("a"), afterEmpty.state.seen)
    }

    @Test
    fun `a later unseen fresh id animates once`() {
        val state = baseline(msg("a", -10_000))
        val plan = planMessageEntrance(
            state,
            listOf(msg("a", -10_000), msg("b", 0)),
            now,
        )
        assertEquals(setOf("b"), plan.animate)
        assertEquals(setOf("a", "b"), plan.state.seen)
        assertEquals(now - 10_000L, plan.state.oldestAt)

        val again = planMessageEntrance(plan.state, listOf(msg("a", -10_000), msg("b", 0)), now)
        assertTrue(again.animate.isEmpty())
    }

    @Test
    fun `an unseen id older than the fresh window stays still`() {
        val state = baseline(msg("a", -10_000))
        val plan = planMessageEntrance(
            state,
            listOf(msg("a", -10_000), msg("history", -FRESH_WINDOW_MS - 1)),
            now,
        )
        assertTrue(plan.animate.isEmpty())
        assertTrue("history" in plan.state.seen)
    }

    @Test
    fun `an older page merge does not animate even if its stamp is fresh`() {
        val state = baseline(msg("a", -1_000))
        val plan = planMessageEntrance(
            state,
            listOf(
                msg("older", -2_000),
                msg("a", -1_000),
                msg("arrival", 0),
            ),
            now,
        )
        assertEquals(setOf("arrival"), plan.animate)
        assertEquals(now - 2_000L, plan.state.oldestAt)
    }

    @Test
    fun `the oldest timestamp never moves forward`() {
        val state = baseline(msg("a", -1_000))
        val plan = planMessageEntrance(state, listOf(msg("a", -1_000)), now)
        assertEquals(now - 1_000L, plan.state.oldestAt)
    }

    @Test
    fun `a future stamp is fresh so clock skew cannot hide an arrival`() {
        val state = baseline(msg("a", -10_000))
        val plan = planMessageEntrance(
            state,
            listOf(msg("a", -10_000), msg("future", 5_000)),
            now,
        )
        assertEquals(setOf("future"), plan.animate)
    }

    @Test
    fun `an unparseable stamp never animates and never sets the oldest`() {
        val base = planMessageEntrance(
            createEntranceState(),
            listOf(EntranceMessage("a", "not a date")),
            now,
        )
        assertTrue(base.state.primed)
        assertNull(base.state.oldestAt)
        val plan = planMessageEntrance(
            base.state,
            listOf(EntranceMessage("a", "not a date"), EntranceMessage("b", "")),
            now,
        )
        assertTrue(plan.animate.isEmpty())
    }

    @Test
    fun `a new optimistic message animates without a fresh timestamp`() {
        val state = baseline(msg("a", -10_000))
        val plan = planMessageEntrance(
            state,
            listOf(msg("a", -10_000), msg("local:1", -60_000, direction = "outgoing")),
            now,
        )
        assertEquals(setOf("local:1"), plan.animate)
    }

    @Test
    fun `replacing an optimistic id does not replay the saved outgoing bubble`() {
        val state = baseline(msg("a", -10_000))
        val sent = planMessageEntrance(
            state,
            listOf(msg("a", -10_000), msg("local:1", 0, direction = "outgoing")),
            now,
        )
        assertEquals(setOf("local:1"), sent.animate)

        val saved = planMessageEntrance(
            sent.state,
            listOf(msg("a", -10_000), msg("server-1", 0, direction = "outgoing")),
            now,
        )
        assertTrue(saved.animate.isEmpty())
        assertEquals(setOf("a", "server-1"), saved.state.seen)
    }

    @Test
    fun `an incoming arrival still animates beside an optimistic replacement`() {
        val state = baseline(msg("a", -10_000))
        val sent = planMessageEntrance(
            state,
            listOf(msg("a", -10_000), msg("local:1", 0, direction = "outgoing")),
            now,
        )
        val saved = planMessageEntrance(
            sent.state,
            listOf(
                msg("a", -10_000),
                msg("server-1", 0, direction = "outgoing"),
                msg("reply", 0, direction = "incoming"),
            ),
            now,
        )
        assertEquals(setOf("reply"), saved.animate)
    }

    @Test
    fun `a new outgoing id animates when no optimistic id vanished`() {
        val state = baseline(msg("a", -10_000))
        val plan = planMessageEntrance(
            state,
            listOf(msg("a", -10_000), msg("server-2", 0, direction = "outgoing")),
            now,
        )
        assertEquals(setOf("server-2"), plan.animate)
    }

    @Test
    fun `a new optimistic outgoing id is skipped while another vanished`() {
        val state = baseline(msg("a", -10_000), msg("local:1", 0, direction = "outgoing"))
        val plan = planMessageEntrance(
            state,
            listOf(
                msg("a", -10_000),
                msg("server-1", 0, direction = "outgoing"),
                msg("local:2", 0, direction = "outgoing"),
            ),
            now,
        )
        assertTrue(plan.animate.isEmpty())
    }

    @Test
    fun `the entrance scale settles from 0_96 to 1`() {
        assertEquals(0.96f, MESSAGE_ENTRANCE_SCALE_FROM, 0.0001f)
        assertEquals(0.96f, messageEntranceScale(0f), 0.0001f)
        assertEquals(0.98f, messageEntranceScale(0.5f), 0.0001f)
        assertEquals(1f, messageEntranceScale(1f), 0.0001f)
    }

    @Test
    fun `the fresh window is an argument`() {
        val state = baseline(msg("a", -10_000))
        val plan = planMessageEntrance(
            state,
            listOf(msg("a", -10_000), msg("b", -500)),
            now,
            windowMs = 400,
        )
        assertTrue(plan.animate.isEmpty())
    }
}
