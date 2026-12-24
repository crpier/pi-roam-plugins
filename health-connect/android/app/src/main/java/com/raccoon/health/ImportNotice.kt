package com.raccoon.health

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import androidx.work.ForegroundInfo
import androidx.work.WorkManager
import java.util.UUID

internal fun Context.importNotice(id: UUID): ForegroundInfo {
    val channel = "active-transfer"
    getSystemService(NotificationManager::class.java).createNotificationChannel(
        NotificationChannel(channel, "Active transfers", NotificationManager.IMPORTANCE_LOW)
    )
    val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java)
        .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP), PendingIntent.FLAG_IMMUTABLE)
    val stop = WorkManager.getInstance(this).createCancelPendingIntent(id)
    val notification = Notification.Builder(this, channel)
        .setContentTitle("Raccoon Capture · Syncing")
        .setContentText("You can lock the screen. Tap to see progress.")
        .setSmallIcon(android.R.drawable.stat_notify_sync_noanim)
        .setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true)
        .setVisibility(Notification.VISIBILITY_SECRET)
        .addAction(Notification.Action.Builder(null, "Stop this run", stop).build())
        .build()
    return ForegroundInfo(310, notification,
        if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0)
}
