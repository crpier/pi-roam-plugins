package com.raccoon.health

import okhttp3.HttpUrl.Companion.toHttpUrl
import java.util.concurrent.TimeUnit
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException

class ReceiverFailure(val code: Int) : IOException("Receiver HTTP $code")

class HealthConnectHostHttpClient internal constructor(
    baseUrl: String,
    private val token: String,
    private val contact: () -> Unit = {},
) : HealthConnectHost {
    companion object {
        fun forIngestion(endpoint: String, token: String, contact: () -> Unit = {}): HealthConnectHostHttpClient {
            require(endpoint.toHttpUrl().isHttps)
            return HealthConnectHostHttpClient(endpoint, token, contact)
        }
    }

    private val origin = baseUrl.toHttpUrl().also {
        require(it.isHttps || it.host == "127.0.0.1" || it.host == "localhost")
        require(it.username.isEmpty() && it.password.isEmpty() && it.query == null && it.fragment == null)
        require(token.isNotBlank())
    }
    private val client = OkHttpClient.Builder()
        .addInterceptor { chain ->
            val response = chain.proceed(chain.request())
            if (AlertPolicy.confirmed(response.code)) runCatching { contact() }
            response
        }
        .followRedirects(false)
        .followSslRedirects(false)
        .connectTimeout(5, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .callTimeout(60, TimeUnit.SECONDS)
        .build()

    override suspend fun getSyncState(
        installationId: String,
        recordTypes: Set<HealthConnectRecordType>,
    ): HostSyncCursor {
        val url = origin.newBuilder().addPathSegments("api/telemetry/health-connect/sync-state")
            .addQueryParameter("installation_id", installationId)
            .addQueryParameter("record_types", recordTypes.joinToString(",") { it.wireName })
            .build()
        val request = Request.Builder()
            .url(url)
            .header("Authorization", "Bearer $token")
            .get()
            .build()
        return executeJson(request).toCursor()
    }

    override suspend fun startBaseline(request: StartBaselineRequest): HostSyncCursor {
        val httpRequest = jsonPost(
            path = "api/telemetry/health-connect/sync-state/baselines",
            body = HealthConnectWireJson.startBaselineRequest(request),
        )
        return executeJson(httpRequest).toCursor()
    }

    override suspend fun uploadBatch(request: HealthConnectBatchRequest): BatchUploadResult {
        val httpRequest = jsonPost(
            path = "api/telemetry/health-connect/batches",
            body = HealthConnectWireJson.batchRequest(request),
        )
        client.newCall(httpRequest).execute().use { response ->
            return when (response.code) {
                200, 201 -> BatchUploadResult.Accepted
                409 -> BatchUploadResult.StaleToken
                else -> throw ReceiverFailure(response.code)
            }
        }
    }

    suspend fun submitRepair(request: HealthConnectBatchRequest): Int {
        require(request.records.isNotEmpty() && request.deletions.isEmpty() && request.expectedToken == request.nextToken)
        val kind = request.records.first().recordType.wireName
        val result = executeJson(jsonPost("api/telemetry/health-connect/batches",HealthConnectWireJson.batchRequest(request)))
        val appended = result.getJSONObject("accepted").getInt(kind)
        check(result.getString("status") == "accepted" && result.getJSONObject("deleted").getInt(kind) == 0)
        check(appended + result.getJSONObject("skipped").getInt(kind) == request.records.size)
        return appended
    }

    override suspend fun uploadStepAggregateSnapshot(request: HealthConnectStepAggregateSnapshotRequest) {
        val httpRequest = jsonPost(
            path = "api/telemetry/health-connect/step-aggregates",
            body = HealthConnectWireJson.stepAggregateSnapshotRequest(request),
        )
        executeJson(httpRequest)
    }

    override suspend fun completeBaseline(request: CompleteBaselineRequest): HostSyncCursor {
        val httpRequest = jsonPost(
            path = "api/telemetry/health-connect/sync-state/baselines/complete",
            body = HealthConnectWireJson.completeBaselineRequest(request),
        )
        return executeJson(httpRequest).toCursor()
    }

    private fun jsonPost(path: String, body: JSONObject): Request {
        val url = origin.newBuilder().addPathSegments(path).build()
        return Request.Builder()
            .url(url)
            .header("Authorization", "Bearer $token")
            .post(body.toString().toRequestBody("application/json".toMediaType()))
            .build()
    }

    private fun executeJson(request: Request): JSONObject {
        client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) {
                throw ReceiverFailure(response.code)
            }
            return JSONObject(response.body?.string().orEmpty())
        }
    }

    private fun JSONObject.toCursor(): HostSyncCursor = HostSyncCursor(
        state = when (getString("status")) {
            "initial" -> HostSyncState.Initial
            "baseline" -> HostSyncState.Baseline
            "changes" -> HostSyncState.Changes
            else -> throw IOException("unknown Health Connect sync status")
        },
        generation = getInt("baseline_generation"),
        token = optString("current_token").takeIf { !isNull("current_token") },
    )
}
