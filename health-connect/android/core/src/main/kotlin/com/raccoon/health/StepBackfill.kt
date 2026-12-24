package com.raccoon.health

import java.time.Duration
import java.time.Instant
import java.time.temporal.ChronoUnit

/** Historical, source-prioritized aggregates only. The live rolling window owns later hours. */
class StepBackfill(
    earliestPermitted: Instant,
    rollingWindowStart: Instant,
) {
    private val firstHour = earliestPermitted.truncatedTo(ChronoUnit.HOURS).let {
        if (it < earliestPermitted) it.plus(Duration.ofHours(1)) else it
    }
    private val boundary = rollingWindowStart.truncatedTo(ChronoUnit.HOURS)

    /** Newest first. Persist the returned boundary only after the upload is acknowledged.
     * A failed read must throw, not masquerade as an authoritative empty snapshot.
     */
    suspend fun next(
        before: Instant? = null,
        read: suspend (Instant, Instant) -> HealthConnectStepAggregateSnapshot,
        upload: suspend (HealthConnectStepAggregateSnapshot) -> Unit,
    ): Instant? {
        val end = before ?: boundary
        require(end <= boundary && end == end.truncatedTo(ChronoUnit.HOURS))
        if (end <= firstHour) return null
        val start = maxOf(firstHour, end.minus(Duration.ofDays(30)))
        val snapshot = read(start, end)
        require(snapshot.startTimeEpochMillis == start.toEpochMilli())
        require(snapshot.endTimeEpochMillis == end.toEpochMilli())
        var previous = snapshot.startTimeEpochMillis
        for (bucket in snapshot.buckets) {
            require(bucket.startTimeEpochMillis >= previous)
            require(bucket.endTimeEpochMillis <= snapshot.endTimeEpochMillis)
            require(bucket.endTimeEpochMillis - bucket.startTimeEpochMillis == 3_600_000L)
            require(bucket.startTimeEpochMillis % 3_600_000L == 0L && bucket.count >= 0)
            previous = bucket.endTimeEpochMillis
        }
        upload(snapshot)
        return start
    }
}
