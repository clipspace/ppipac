package dev.ppipac.spike

import dev.ppipac.spike.data.dayLabel
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Test

/** `formatDayLabel` from `lib/format.ts`, in the `en-GB` locale the RN client pins. */
class DayLabelTest {

    private fun at(date: LocalDate): String =
        date.atTime(12, 0).atZone(ZoneId.systemDefault()).toInstant().toString()

    @Test
    fun todayAndYesterdayAreNamed() {
        val today = LocalDate.now()
        assertEquals("Today", dayLabel(at(today)))
        assertEquals("Yesterday", dayLabel(at(today.minusDays(1))))
    }

    @Test
    fun olderDatesUseTheLongForm() {
        val today = LocalDate.now()
        val past = today.minusDays(10)
        val pattern = if (past.year == today.year) "EEEE, d MMMM" else "EEEE, d MMMM yyyy"
        assertEquals(
            DateTimeFormatter.ofPattern(pattern, Locale.UK).format(past),
            dayLabel(at(past)),
        )

        val otherYear = today.minusYears(2)
        assertEquals(
            DateTimeFormatter.ofPattern("EEEE, d MMMM yyyy", Locale.UK).format(otherYear),
            dayLabel(at(otherYear)),
        )
    }

    @Test
    fun unparseableTimestampIsBlank() {
        assertEquals("", dayLabel("not a date"))
    }
}
