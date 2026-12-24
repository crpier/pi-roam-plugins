package com.raccoon.health

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.work.*
import java.util.concurrent.TimeUnit

/** Does not need network access and never contacts the server to check itself. */
class Watchdog(context: Context, params: WorkerParameters) : Worker(context,params) {
    override fun doWork(): Result {
        synchronized(lock) {
            val p = applicationContext.state()
            if (!p.getBoolean("watch", false) || !p.contains("token")) return Result.success()
            val last = p.getLong("contact",0)
            if (!AlertPolicy.due(System.currentTimeMillis(),last,p.getLong("notified",0))) return Result.success()
            if (post(applicationContext,false)) p.edit().putLong("notified",last).commit()
        }
        return Result.success()
    }

    companion object {
        private val lock = Any()
        private const val CHANNEL = "capture-contact"
        private const val ID = 301
        private fun manager(c: Context) = c.getSystemService(NotificationManager::class.java)

        fun contact(c: Context) = synchronized(lock) {
            val p = c.state()
            if (p.contains("token")) {
                val clear = p.contains("notified")
                p.edit().putLong("confirmed",System.currentTimeMillis()).putLong("contact",System.currentTimeMillis()).remove("notified").apply()
                if (clear) manager(c).cancel(ID)
            }
        }

        fun enable(c: Context, on: Boolean) = synchronized(lock) {
            val p = c.state()
            val edit = p.edit().putBoolean("watch",on).remove("notified")
            if (on && !p.contains("contact")) edit.putLong("contact",System.currentTimeMillis())
            edit.apply()
            val work = WorkManager.getInstance(c)
            if (on) {
                work.enqueueUniquePeriodicWork(CHANNEL,ExistingPeriodicWorkPolicy.KEEP,
                    PeriodicWorkRequestBuilder<Watchdog>(15,TimeUnit.MINUTES).build())
            } else {
                work.cancelUniqueWork(CHANNEL)
                manager(c).cancel(ID)
            }
            Unit
        }

        fun post(c: Context, test: Boolean): Boolean {
            val m = manager(c)
            if (Build.VERSION.SDK_INT >= 33 && c.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false
            m.createNotificationChannel(NotificationChannel(CHANNEL,"Sync interruptions",NotificationManager.IMPORTANCE_DEFAULT))
            if (!m.areNotificationsEnabled() || m.getNotificationChannel(CHANNEL).importance == NotificationManager.IMPORTANCE_NONE) return false
            val open = PendingIntent.getActivity(c,0,Intent(c,MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP),PendingIntent.FLAG_IMMUTABLE)
            val text = if (test) "Test only. No sync was triggered." else "No confirmed contact for 3 hours. Check your private network and automatic sync."
            val alert = Notification.Builder(c,CHANNEL).setSmallIcon(android.R.drawable.stat_notify_sync_noanim)
                .setContentTitle(if (test) "Raccoon test" else "Check Raccoon Capture")
                .setVisibility(Notification.VISIBILITY_SECRET).setAutoCancel(true).setOnlyAlertOnce(true)
                .setContentText(text).setStyle(Notification.BigTextStyle().bigText(text)).setContentIntent(open).build()
            m.notify(if (test) ID+1 else ID,alert)
            return true
        }
    }
}
