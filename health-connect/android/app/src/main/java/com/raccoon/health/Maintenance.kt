package com.raccoon.health

import android.content.Context
import android.net.ConnectivityManager
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import java.util.Date

/** Run only after catch-up. Never mark a partial read complete or block future changes. */
internal suspend fun Context.maintain(source: AndroidHealthConnectSource, host: HealthConnectHostHttpClient,
    installation: String, types: Set<HealthConnectRecordType>, history: Boolean, ids: RequestIds) {
    val p = state()
    val now = System.currentTimeMillis()
    val sleep = HealthConnectRecordType.SLEEP
    fun due(kind: HealthConnectRecordType) = Repair.daysDue(now,p.getLong("day.$kind",0),p.getLong("week.$kind",0),history)
    suspend fun checkRange(kind: HealthConnectRecordType, start: Long, end: Long, custom: Boolean) {
        val key = if (kind == sleep) "sleepCheck" else "otherCheck"
        p.edit().putString(key,"Checking ${kind.wireName}…").apply()
        try {
            val zone = java.time.ZoneId.systemDefault()
            val today = java.time.Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
            val wakes = mutableSetOf<java.time.LocalDate>()
            val result = Repair.scan(source,host,installation,types,kind,start,end,ids) { request ->
                if (kind == sleep) request.records.forEach { row ->
                    val day = java.time.Instant.ofEpochMilli(requireNotNull(row.endTimeEpochMillis)).atZone(zone).toLocalDate()
                    if (day >= today.minusDays(30) && day < today) wakes += day
                }
                host.submitRepair(request)
            }
            currentCoroutineContext().ensureActive()
            val edit = p.edit().putString(key,"${kind.wireName} · ${result.checked} checked · ${result.appended} new versions · ${Date(now)}")
            if (kind == sleep && start == 0L) {
                edit.putString("sleepAudit","Full source scan · ${result.checked} sessions · ${wakes.size}/30 previous wake dates ($zone) · ${result.appended} new versions · ${Date(now)}")
                edit.putBoolean("sleepHistoryChecked",true)
            }
            if (!custom) {
                edit.putLong("day.$kind",now)
                if (now-start >= 30*Repair.DAY) edit.putLong("week.$kind",now)
            } else if (p.getString("checkKind",null)==kind.name && p.getLong("checkFrom",-1)==start && p.getLong("checkTo",-1)==end) {
                edit.remove("checkFrom").remove("checkTo").remove("checkKind")
            }
            check(edit.commit())
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) {
            p.edit().putString(key,"${kind.wireName} check incomplete · ${e.javaClass.simpleName} · will retry").apply()
        }
    }
    val from = p.getLong("checkFrom",-1)
    val to = p.getLong("checkTo",-1)
    val requested = types.firstOrNull { it.name == p.getString("checkKind",null) && from>=0 && to>from && history }
    if (sleep in types) {
        val days = due(sleep)
        when {
            requested==sleep -> checkRange(sleep,from,to,true)
            history && !p.getBoolean("sleepHistoryChecked",false) -> checkRange(sleep,0,now,false)
            days>0 -> checkRange(sleep,now-days*Repair.DAY,now,false)
        }
    }
    if (requested!=null) {
        if (requested!=sleep) checkRange(requested,from,to,true)
        return
    }
    // Spread non-sleep checks across syncs, skip metered networks. Rotate even
    // on a provider failure, so one bad category cannot starve the others.
    if (getSystemService(ConnectivityManager::class.java).isActiveNetworkMetered) return
    val pending = types.filter { it != sleep && due(it)>0 }
    val next = pending.firstOrNull { it.ordinal>p.getInt("rotation",-1) } ?: pending.firstOrNull() ?: return
    p.edit().putInt("rotation",next.ordinal).apply()
    checkRange(next,now-due(next)*Repair.DAY,now,false)
}
