package com.raccoon.health

import android.os.SystemClock
import android.content.Context
import android.content.SharedPreferences
import androidx.work.*
import java.time.Instant
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.*

val ENDPOINT: String = BuildConfig.RECEIVER_URL
fun Context.state(): SharedPreferences = getSharedPreferences("health", Context.MODE_PRIVATE)

private object Ids : RequestIds {
    override fun next() = UUID.randomUUID().toString()
    override fun stable(key: String) = UUID.nameUUIDFromBytes(key.toByteArray()).toString()
}

private class Pages(val prefs: SharedPreferences) : HealthConnectBaselineCheckpointStore {
    private fun types(key: String) = prefs.getStringSet(key, emptySet()).orEmpty()
        .mapTo(linkedSetOf(), HealthConnectRecordType::valueOf)

    override suspend fun loadBaselineCheckpoint(): HealthConnectBaselineCheckpoint? {
        val token = prefs.getString("starting", null) ?: return null
        return HealthConnectBaselineCheckpoint(prefs.getInt("generation", 0), token, types("types"),
            HealthConnectBaselineScanProgress(prefs.getLong("from",0), prefs.getLong("to",0), types("done"),
                prefs.getString("type",null)?.let(HealthConnectRecordType::valueOf), prefs.getString("page",null)))
    }
    override suspend fun saveBaselineCheckpoint(checkpoint: HealthConnectBaselineCheckpoint) {
        val p = checkpoint.scanProgress
        check(prefs.edit().putString("starting",checkpoint.startingToken).putInt("generation",checkpoint.generation)
            .putStringSet("types", checkpoint.recordTypes.map { it.name }.toSet())
            .putLong("from",p.startTimeEpochMillis).putLong("to",p.endTimeEpochMillis)
            .putStringSet("done", p.completedRecordTypes.map { it.name }.toSet())
            .putString("type",p.currentRecordType?.name).putString("page",p.nextPageToken)
            .putLong("saved",System.currentTimeMillis()).putInt("failures",0).commit())
    }
    override suspend fun clearBaselineCheckpoint() {
        check(prefs.edit().remove("starting").remove("page").remove("progress").remove("saved").commit())
    }
}

class Sync(context: Context, params: WorkerParameters) : CoroutineWorker(context,params) {
    private val prefs = context.state()
    override suspend fun getForegroundInfo() = applicationContext.importNotice(id)
    private val manual get() = "manual" in tags
    private val automatic get() = "automatic" in tags || "auto-tail" in tags
    private fun status(message: String) = prefs.edit().putString("status", message).apply()
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        if (automatic && !prefs.getBoolean("auto",false)) return@withContext Result.success()
        when (val run = guard.runIfIdle {
            if (automatic) prefs.edit().putLong("autoAttempt",System.currentTimeMillis()).apply()
            val promoted = if (manual) try {
                setForeground(getForegroundInfo())
                true
            } catch (e: CancellationException) { throw e }
              catch (_: Exception) { false } else false
            val mode = when {
                promoted -> "Visible transfer"
                manual -> "Android deferred foreground mode · short batches"
                else -> "Background"
            }
            prefs.edit().putString("mode",mode).putLong("attempt",System.currentTimeMillis()).apply()
            try {
                val result = synchronize(promoted)
                if (automatic) prefs.edit().putString("autoEvent",prefs.getString("status","Unknown")).apply()
                result
            } catch (e: CancellationException) {
                if (automatic) prefs.edit().putString("autoEvent",if (android.os.Build.VERSION.SDK_INT >= 31) "Stopped · WorkManager reason $stopReason" else "Stopped by system or user").apply()
                status("Stopped by Android or user · checkpoint retained")
                throw e
            }
        }) {
            HealthConnectSyncRun.AlreadyRunning -> if (manual) Result.retry() else Result.success()
            is HealthConnectSyncRun.Completed -> run.value
        }
    }
    private fun retry(reason: String): Result {
        val failures = prefs.getInt("failures",0)+1
        prefs.edit().putInt("failures",failures).apply()
        status(reason)
        return if (failures <= 3) Result.retry() else Result.failure()
    }
    private suspend fun synchronize(promoted: Boolean): Result {
        val since = SystemClock.elapsedRealtime()
        var pages = 0
        var rows = 0
        var category: HealthConnectRecordType? = null
        val token = prefs.getString("token",null) ?: return Result.failure()
        if (prefs.getString("receiver",null) != ENDPOINT) {
            status("Receiver changed. Confirm the address and pair again before syncing.")
            return Result.failure()
        }
        val installation = requireNotNull(prefs.getString("installation",null))
        try {
            val granted = AndroidHealthConnectEnvironment(applicationContext).grantedPermissions()
            val types = HealthConnectPermissions.grantedRecordTypes(granted)
            if (types.isEmpty()) throw SecurityException()
            val history = HealthConnectPermissions.READ_HEALTH_DATA_HISTORY in granted
            val id = installation + if (history) "-history" else "-recent"
            val source = AndroidHealthConnectSource.fromContext(applicationContext, history)
            val target = HealthConnectHostHttpClient.forIngestion(ENDPOINT,token) { Watchdog.contact(applicationContext) }
            val host = object : HealthConnectHost by target {
                override suspend fun uploadBatch(request: HealthConnectBatchRequest): BatchUploadResult {
                    currentCoroutineContext().ensureActive()
                    status("Uploading ${request.records.firstOrNull()?.recordType?.wireName ?: "changes"}")
                    if (request.deletions.any { it.recordType == HealthConnectRecordType.SLEEP }) {
                        check(prefs.edit().remove("sleepHistoryChecked").remove("day.SLEEP").commit())
                    }
                    val response = target.uploadBatch(request)
                    val first = request.records.filterIsInstance<HealthConnectRecord.Steps>().minOfOrNull { it.startTimeEpochMillis }
                    if (response == BatchUploadResult.Accepted && first != null && first < prefs.getLong("earliest",Long.MAX_VALUE)) {
                        check(prefs.edit().putLong("earliest",first).commit())
                    }
                    return response
                }
                override suspend fun uploadStepAggregateSnapshot(request: HealthConnectStepAggregateSnapshotRequest) {
                    target.uploadStepAggregateSnapshot(request)
                    if (history && !prefs.contains("before")) check(prefs.edit().putLong("before",request.snapshot.startTimeEpochMillis).commit())
                }
            }
            status("Syncing over HTTPS…")
            val coordinator = HealthConnectSyncCoordinator(id,types,source,host,Ids,Pages(prefs)) { page ->
                val p = page.progress
                val kind = page.records.firstOrNull()?.recordType ?: p.currentRecordType
                if (kind != category) { rows = 0; category = kind }
                rows += page.records.size
                val date = page.records.lastOrNull()?.startTimeEpochMillis?.let {
                    Instant.ofEpochMilli(it).toString().take(10)
                }
                val detail = if (kind == null) "" else "\n${kind.wireName.replace('_',' ')} · $rows records this run" +
                    (date?.let { " · through $it UTC" } ?: "")
                prefs.edit().putString("progress", "${p.completedRecordTypes.size}/${types.size} complete$detail").apply()
                status("Initial scan")
                ImportPolicy.yieldNow(promoted, ++pages, SystemClock.elapsedRealtime() - since)
            }
            when (coordinator.syncOnce()) {
                HealthConnectSyncResult.Continue -> {
                    status("Checkpoint saved · more to import")
                    currentCoroutineContext().ensureActive()
                    if (prefs.contains("token") && (!automatic || prefs.getBoolean("auto",false))) {
                        val next = OneTimeWorkRequestBuilder<Sync>().setConstraints(connected)
                            .addTag(if (automatic) "auto-tail" else "continuation")
                            .setBackoffCriteria(BackoffPolicy.LINEAR,10,TimeUnit.SECONDS).build()
                        // New work starts at attempt zero. Only actual failures use backoff.
                        WorkManager.getInstance(applicationContext).enqueueUniqueWork(
                            if (automatic) "auto-tail" else "import-tail",
                            ExistingWorkPolicy.APPEND_OR_REPLACE,next).result.get()
                    }
                    return Result.success()
                }
                is HealthConnectSyncResult.Failed -> return retry("Sync cursor changed")
                HealthConnectSyncResult.Success -> prefs.edit().putInt("failures",0).apply()
            }
            prefs.edit().putLong("success",System.currentTimeMillis()).apply()
            if (automatic) prefs.edit().putLong("autoSuccess",System.currentTimeMillis()).apply()
            status("Synced · checking recent records")
            applicationContext.maintain(source,target,id,types,history,Ids)
            if (history && HealthConnectRecordType.STEPS in types && prefs.contains("earliest")) {
                val before = Instant.ofEpochMilli(prefs.getLong("before",0))
                val plan = StepBackfill(Instant.ofEpochMilli(prefs.getLong("earliest",0)),before)
                val next = plan.next(null,source::readAggregates) { snapshot ->
                    currentCoroutineContext().ensureActive()
                    target.uploadStepAggregateSnapshot(HealthConnectStepAggregateSnapshotRequest(id,
                        Ids.stable("history:$id:$snapshot"),snapshot))
                }
                if (next != null) {
                    check(prefs.edit().putLong("before",next.toEpochMilli()).commit())
                    status("Synced · step history extended to $next")
                    return Result.success()
                }
            }
            status("Synced · ${types.size} categories")
            return Result.success()
        } catch (e: CancellationException) { throw e }
        catch (_: SecurityException) { status("Check Health Connect permissions and background access"); return Result.failure() }
        catch (_: PageReadTimeout) { return retry("Health Connect page read timed out") }
        catch (e: ReceiverFailure) { return retry("Receiver HTTP ${e.code}") }
        catch (_: java.net.SocketTimeoutException) { return retry("Receiver timed out") }
        catch (_: java.io.IOException) { return retry("Connection interrupted · check your private network") }
        catch (e: Exception) {
            // Never display raw exceptions, tokens or payloads.
            return retry("Sync interrupted · ${e.javaClass.simpleName}")
        }
    }
    companion object {
        private val guard = HealthConnectSyncGuard()
        private val connected = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
        fun schedule(context: Context, periodic: Boolean) {
            val work = WorkManager.getInstance(context)
            if (periodic) work.enqueueUniquePeriodicWork("auto",ExistingPeriodicWorkPolicy.KEEP,
                PeriodicWorkRequestBuilder<Sync>(15,TimeUnit.MINUTES).addTag("automatic").setConstraints(connected).setBackoffCriteria(BackoffPolicy.LINEAR,10,TimeUnit.SECONDS).build())
            else work.enqueueUniqueWork("visible-sync",ExistingWorkPolicy.KEEP,
                OneTimeWorkRequestBuilder<Sync>().addTag("manual").setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST).setConstraints(connected).setBackoffCriteria(BackoffPolicy.LINEAR,10,TimeUnit.SECONDS).build())
        }
    }
}
