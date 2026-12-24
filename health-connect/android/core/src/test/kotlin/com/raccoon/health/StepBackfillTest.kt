package com.raccoon.health

import java.time.Instant
import java.time.Duration
import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Test

class StepBackfillTest {
    private val first = Instant.parse("2026-09-02T00:00:00Z")
    private val last = first.plus(Duration.ofDays(65))
    private val plan = StepBackfill(first.plusSeconds(1), last)
    private fun snapshot(a: Instant, b: Instant) =
        HealthConnectStepAggregateSnapshot(a.toEpochMilli(), b.toEpochMilli(), emptyList())

    @Test fun contiguousAndResumable() = runTest {
        val starts = mutableListOf<Instant>()
        var end: Instant? = null
        do {
            end = plan.next(end, ::snapshot) {
                assertEquals((end ?: last).toEpochMilli(), it.endTimeEpochMillis)
                starts.add(Instant.ofEpochMilli(it.startTimeEpochMillis))
            }
        } while (end != null)
        assertEquals(listOf(35L, 5L).map { first.plus(Duration.ofDays(it)) } + first.plusSeconds(3600), starts)
    }

    @Test fun denialOrInterruptedUploadDoesNotAdvance() = runTest {
        val denied = StepBackfill(last.plusSeconds(1), last)
        assertNull(denied.next(null, ::snapshot) { error("not permitted") })
        val failure = runCatching { plan.next(null, ::snapshot) { error("offline") } }
        assertTrue(failure.isFailure)
        assertEquals(last.minus(Duration.ofDays(30)), plan.next(null, ::snapshot) {})
        val mismatch = runCatching { plan.next(null, { _, _ -> snapshot(first,last) }) {} }
        assertTrue(mismatch.exceptionOrNull() is IllegalArgumentException)
    }

    @Test fun productionRejectsCleartext() {
        assertThrows(IllegalArgumentException::class.java) {
            HealthConnectHostHttpClient.forIngestion("http://example.org", "fixture")
        }
    }
}
