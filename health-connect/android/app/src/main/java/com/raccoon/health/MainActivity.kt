package com.raccoon.health

import android.app.Activity
import android.content.SharedPreferences
import android.os.Bundle
import android.text.InputType
import android.view.WindowManager
import android.widget.*
import androidx.activity.ComponentActivity
import androidx.health.connect.client.PermissionController
import androidx.lifecycle.lifecycleScope
import androidx.work.WorkManager
import androidx.work.WorkInfo
import kotlinx.coroutines.launch
import java.util.Date
import java.util.UUID

private const val NOTICE = "Read-only access. Choose which Health Connect categories to share. Sync sends those records, including details like workout notes, to the private HTTPS server shown below. History allows older records; background access allows unattended sync. Disconnect stops future sync, not transfers already in progress or data saved on the server. Revoke permissions in Health Connect."
class Rationale : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(TextView(this).apply { text = NOTICE; textSize = 18f; setPadding(56,180,56,80) })
    }
}
class MainActivity : ComponentActivity() {
    private val notifyPermission = registerForActivityResult(androidx.activity.result.contract.ActivityResultContracts.RequestPermission()) { allowed ->
        if (allowed && state().contains("token")) Watchdog.enable(this,true)
        else Toast.makeText(this,"Notifications not enabled",Toast.LENGTH_LONG).show()
    }
    private val transferPermission = registerForActivityResult(androidx.activity.result.contract.ActivityResultContracts.RequestPermission()) { allowed ->
        if (!allowed) Toast.makeText(this,"Transfer notifications hidden by Android",Toast.LENGTH_LONG).show()
        if (state().contains("token")) Sync.schedule(this,false)
    }
    private lateinit var status: TextView
    private lateinit var access: TextView
    private val permission = registerForActivityResult(PermissionController.createRequestPermissionResultContract()) { refresh() }
    private val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, _ -> showState() }
    private var jobs = emptyList<WorkInfo>()
    private fun showState() {
        val p = state()
        val last = p.getLong("success",0)
        val phase = when {
            jobs.any { it.state == WorkInfo.State.RUNNING } -> "Running"
            jobs.any { it.state == WorkInfo.State.ENQUEUED && it.runAttemptCount > 0 } -> "Waiting for Android to retry"
            jobs.any { it.state == WorkInfo.State.ENQUEUED && it.periodicityInfo == null } -> "Queued"
            p.contains("starting") -> "Paused · checkpoint retained"
            else -> "Idle"
        }
        val saved = p.getLong("saved",0)
        status.text = if (!p.contains("token")) "Disconnected" else buildString {
            appendLine(phase)
            val attempted = p.getLong("attempt",0)
            if (attempted > 0) appendLine("Last start: ${Date(attempted)} · ${p.getString("mode","")}")
            fun stamp(key:String) = p.getLong(key,0).takeIf { it>0 }?.let { Date(it).toString() } ?: "not observed yet"
            appendLine("Receiver confirmed: ${stamp("confirmed")}")
            p.getString("sleepAudit",null)?.let { appendLine(it) }
            p.getString("sleepCheck",null)?.let { appendLine(it) }
            p.getString("otherCheck",null)?.let { appendLine(it) }
            if (p.getBoolean("auto",false)) {
                appendLine("Automatic start: ${stamp("autoAttempt")} · last success: ${stamp("autoSuccess")}")
                p.getString("autoEvent",null)?.let { appendLine("Last automatic result: $it") }
                val net = getSystemService(android.net.ConnectivityManager::class.java)
                val caps = net.getNetworkCapabilities(net.activeNetwork)
                val power = getSystemService(android.os.PowerManager::class.java)
                appendLine("Now: network validated ${caps?.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_VALIDATED)==true} · metered ${net.isActiveNetworkMetered} · saver ${power.isPowerSaveMode} · idle ${power.isDeviceIdleMode}")
                val periodic = jobs.firstOrNull { it.periodicityInfo != null && !it.state.isFinished }
                if (periodic == null) appendLine("No periodic job found · toggle automatic sync off and on")
                else if (periodic.state == WorkInfo.State.ENQUEUED && periodic.nextScheduleTimeMillis < Long.MAX_VALUE)
                    appendLine("Next eligible: ${Date(periodic.nextScheduleTimeMillis)} · Android decides actual time")
            }
            if (getSystemService(android.app.ActivityManager::class.java).isBackgroundRestricted)
                appendLine("Android restricts background activity · check app battery settings")
            appendLine("Last event: ${p.getString("status","Ready")}")
            if (p.contains("starting")) {
                p.getString("progress",null)?.let { appendLine(it) }
                if (saved > 0) appendLine("Saved: ${Date(saved)}")
            }
            appendLine("Last full sync: ${if(last==0L) "never" else Date(last)}")
            appendLine("3-hour contact alerts: ${if(p.getBoolean("watch",false)) "on" else "off"}")
            append("Automatic sync: ${if(p.getBoolean("auto",false)) "on" else "off"}")
        }
    }
    private fun refresh() {
        showState()
        lifecycleScope.launch {
            val env = AndroidHealthConnectEnvironment(this@MainActivity)
            access.text = try {
                val granted = env.grantedPermissions()
                "${HealthConnectPermissions.grantedRecordTypes(granted).size} categories · History: ${HealthConnectPermissions.READ_HEALTH_DATA_HISTORY in granted} · Background: ${HealthConnectPermissions.READ_HEALTH_DATA_IN_BACKGROUND in granted}"
            } catch (_: Exception) { "Health Connect unavailable" }
        }
    }
    override fun onResume() { super.onResume(); state().registerOnSharedPreferenceChangeListener(listener); refresh() }
    override fun onPause() { state().unregisterOnSharedPreferenceChangeListener(listener); super.onPause() }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        val column = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(52,160,52,160) }
        fun label(value:String, size:Float = 16f) = TextView(this).apply {
            text = value; textSize = size; setPadding(0,20,0,20); column.addView(this)
        }
        fun button(value:String, action:()->Unit) { column.addView(Button(this).apply {
            text=value; isAllCaps=false; setOnClickListener { action() }
        }) }
        fun message(text:String) = Toast.makeText(this,text,Toast.LENGTH_LONG).show()
        label("Raccoon Capture · 0.3.0",28f)
        if (state().getBoolean("auto",false) && state().contains("token")) Sync.schedule(this,true)
        status = label("")
        WorkManager.getInstance(this).getWorkInfosByTagLiveData(Sync::class.java.name).observe(this) {
            jobs = it.orEmpty()
            showState()
        }
        label(NOTICE,14f)
        access = label("")
        button("Choose data and permissions") {
            try {
                val optional = AndroidHealthConnectEnvironment(this).supportedOptionalPermissions()
                permission.launch(HealthConnectPermissions.requested(optional))
            } catch (_: Exception) { message("Install or update Health Connect") }
        }
        label(ENDPOINT,14f)
        val field = EditText(this).apply {
            inputType=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            hint="Private upload token"; isSaveEnabled=false; importantForAutofill=android.view.View.IMPORTANT_FOR_AUTOFILL_NO
        }
        column.addView(field)
        button("Save pairing locally") {
            val key=field.text.toString().trim()
            if (ENDPOINT == "https://unconfigured.invalid/") message("Set captureEndpoint at build time first")
            else if (key.length<32 || !key.all { it.code in 33..126 }) message("Enter the private upload token")
            else {
                state().edit().putString("receiver",ENDPOINT).putString("token",key).putString("installation",state().getString("installation",null) ?: UUID.randomUUID().toString()).apply()
                field.text.clear()
            }
        }
        label("For unattended sync grant Background access and enable automatic sync. For a long import tap Sync now with the app open, then lock the phone. Android can delay background work.",14f)
        button("Open app settings · battery and notifications") {
            startActivity(android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                android.net.Uri.parse("package:$packageName")))
        }
        button("Sync now") {
            if (!state().contains("token")) message("Save pairing first")
            else if (android.os.Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED)
                transferPermission.launch(android.Manifest.permission.POST_NOTIFICATIONS)
            else Sync.schedule(this,false)
        }
        button("Toggle automatic sync · about every 15 min") {
            lifecycleScope.launch {
                val enable=!state().getBoolean("auto",false)
                if (enable) {
                    val granted=runCatching { AndroidHealthConnectEnvironment(this@MainActivity).grantedPermissions() }.getOrNull().orEmpty()
                    if (!state().contains("token") || HealthConnectPermissions.READ_HEALTH_DATA_IN_BACKGROUND !in granted) {
                        message("Pair and grant background access first"); return@launch
                    }
                    state().edit().putBoolean("auto",true).apply()
                    Sync.schedule(this@MainActivity,true)
                } else {
                    state().edit().putBoolean("auto",false).apply()
                    WorkManager.getInstance(this@MainActivity).apply {
                        cancelUniqueWork("auto")
                        cancelUniqueWork("auto-tail")
                    }
                }
            }
        }
        label("Sleep checks reread Health Connect and repair missing records. The first full check runs after sync. Other categories rotate on unmetered networks. Custom dates are inclusive, by session start, phone time.",14f)
        val range = EditText(this).apply { hint="YYYY-MM-DD to YYYY-MM-DD or blank for all" }
        column.addView(range)
        val choices = listOf(HealthConnectRecordType.SLEEP) + HealthConnectRecordType.entries.filter { it != HealthConnectRecordType.SLEEP }
        val picker = Spinner(this).apply {
            adapter = ArrayAdapter(this@MainActivity,android.R.layout.simple_spinner_dropdown_item,choices.map { it.wireName })
        }
        column.addView(picker)
        label("For other categories enter a range up to 30 days. Large checks can use substantial data; use Wi-Fi.",14f)
        button("Recheck selected category") {
            lifecycleScope.launch {
                val p=state()
                val grants=runCatching { AndroidHealthConnectEnvironment(this@MainActivity).grantedPermissions() }.getOrNull().orEmpty()
                val selected=choices[picker.selectedItemPosition]
                if (!p.contains("token") || selected !in HealthConnectPermissions.grantedRecordTypes(grants) || HealthConnectPermissions.READ_HEALTH_DATA_HISTORY !in grants) {
                    message("Pair and grant category and history access first");return@launch
                }
                val now=System.currentTimeMillis()
                val dates=range.text.toString().trim()
                val bounds=runCatching {
                    if (dates.isEmpty()) { require(selected==HealthConnectRecordType.SLEEP); 0L to now } else {
                        val parts=dates.split(" to ")
                        require(parts.size==2)
                        if (selected!=HealthConnectRecordType.SLEEP) require(java.time.LocalDate.parse(parts[1]) < java.time.LocalDate.parse(parts[0]).plusDays(30))
                        val zone=java.time.ZoneId.systemDefault()
                        val a=java.time.LocalDate.parse(parts[0]).atStartOfDay(zone).toInstant().toEpochMilli()
                        val b=java.time.LocalDate.parse(parts[1]).plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli()
                        require(a>=0 && a<minOf(b,now)); a to minOf(b,now)
                    }
                }.getOrNull() ?: run {message("Check the date range");return@launch}
                p.edit().putLong("checkFrom",bounds.first).putLong("checkTo",bounds.second).putString("checkKind",selected.name)
                    .putString(if(selected==HealthConnectRecordType.SLEEP) "sleepCheck" else "otherCheck","${selected.wireName} check queued").apply()
                Sync.schedule(this@MainActivity,false)
            }
        }
        label("Local alerts run independently of automatic sync and can warn you even when offline. Android may delay checks.",14f)
        button("Toggle 3-hour contact alerts") {
            if (state().getBoolean("watch",false)) Watchdog.enable(this,false)
            else if (!state().contains("token")) message("Save pairing first")
            else if (android.os.Build.VERSION.SDK_INT >= 33) notifyPermission.launch(android.Manifest.permission.POST_NOTIFICATIONS)
            else Watchdog.enable(this,true)
        }
        button("Test notification") {
            if (!Watchdog.post(this,true)) message("Allow notifications in Android settings first")
        }
        button("Disconnect and remove token") {
            Watchdog.enable(this,false)
            state().edit().remove("contact").remove("confirmed").remove("checkFrom").remove("checkTo").remove("sleepHistoryChecked").remove("sleepCheck").remove("sleepAudit").remove("otherCheck").apply()
            state().edit().remove("token").putBoolean("auto",false).remove("status").apply()
            WorkManager.getInstance(this).cancelAllWork()
        }
        setContentView(ScrollView(this).apply { addView(column) })
    }
}
