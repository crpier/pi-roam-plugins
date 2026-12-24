package com.raccoon.health

import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive

// v3 applies writes before deletes. Split at every delete → write boundary;
// keep the page cursor fixed until the last batch, including deletion-only pages.
internal data class ChangeChunk(val records: List<HealthConnectRecord>, val deletions: List<HealthConnectDeletion>)

internal fun HealthConnectChanges.orderedChunks(limit: Int): List<ChangeChunk> {
    require(deletionOffsets.size == deletions.size)
    val out = mutableListOf<ChangeChunk>()
    var start = 0
    var i = 0
    while (i < deletions.size) {
        val end = deletionOffsets[i]
        require(end in start..records.size)
        val first = i
        while (i < deletions.size && deletionOffsets[i] == end && i-first < limit) i++
        while (end-start > limit) {
            out += ChangeChunk(records.subList(start,start+limit),emptyList())
            start += limit
        }
        out += ChangeChunk(records.subList(start,end),deletions.subList(first,i))
        start = end
    }
    records.subList(start,records.size).chunked(limit).forEach { out += ChangeChunk(it,emptyList()) }
    return out.ifEmpty { listOf(ChangeChunk(emptyList(),emptyList())) }
}

object Repair {
    const val DAY = 86_400_000L
    fun daysDue(now: Long, daily: Long, weekly: Long, history: Boolean): Int = when {
        history && (weekly == 0L || now-weekly >= 7*DAY || now < weekly) -> 30
        daily == 0L || now-daily >= DAY || now < daily -> 7
        else -> 0
    }

    data class Report(val checked: Int, val appended: Int)

    // Positive observations only. An absent row, interrupted page or restricted
    // permission must never be treated as evidence for deleting a record.
    suspend fun scan(source: HealthConnectSource, host: HealthConnectHost, installation: String,
        types: Set<HealthConnectRecordType>, kind: HealthConnectRecordType,
        start: Long, end: Long, ids: RequestIds,
        submit: suspend (HealthConnectBatchRequest) -> Int): Report {
        require(kind in types && start >= 0 && start < end)
        val cursor = host.getSyncState(installation,types)
        check(cursor.state == HostSyncState.Changes)
        val token = requireNotNull(cursor.token)
        val progress = HealthConnectBaselineScanProgress(start,end,emptySet(),null,null)
        var checked = 0
        var appended = 0
        var finished = false
        source.scanBaseline(setOf(kind), progress) { page ->
            check(!finished)
            for (records in page.records.chunked(250)) {
                currentCoroutineContext().ensureActive()
                check(records.all { it.recordType == kind })
                // Fresh observation ID: a previously deleted identical payload must
                // be evaluated against the current version, not an old replay.
                val changed = submit(HealthConnectBatchRequest(installation,types,ids.next(),
                    HealthConnectBatchMode.Changes,token,token,records,emptyList()))
                check(changed in 0..records.size)
                checked += records.size
                appended += changed
            }
            finished = kind in page.progress.completedRecordTypes && page.progress.nextPageToken == null
        }
        check(finished)
        return Report(checked,appended)
    }
}
