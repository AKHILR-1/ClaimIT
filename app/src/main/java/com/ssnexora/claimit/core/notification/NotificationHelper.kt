package com.ssnexora.claimit.core.notification

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import com.ssnexora.claimit.MainActivity
import com.ssnexora.claimit.R

object NotificationHelper {

    private const val TAG = "NotificationHelper"
    private const val CHANNEL_ID = "claimit_notifications_channel"
    private const val CHANNEL_NAME = "ClaimIT Alerts"

    fun showNotification(
        context: Context,
        title: String,
        body: String,
        itemId: String = "",
        claimId: String = "",
        type: String = ""
    ) {
        try {
            val notificationManager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                ?: return

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val channel = NotificationChannel(
                    CHANNEL_ID,
                    CHANNEL_NAME,
                    NotificationManager.IMPORTANCE_HIGH
                ).apply {
                    description = "Notifications for Lost & Found items and ownership claims"
                    enableVibration(true)
                    setShowBadge(true)
                }
                notificationManager.createNotificationChannel(channel)
            }

            val intent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra("EXTRA_ITEM_ID", itemId)
                putExtra("EXTRA_CLAIM_ID", claimId)
                putExtra("EXTRA_NOTIFICATION_TYPE", type)
            }

            val pendingIntent = PendingIntent.getActivity(
                context,
                System.currentTimeMillis().toInt(),
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )

            val builder = NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.claimit_logo)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setDefaults(NotificationCompat.DEFAULT_ALL)
                .setAutoCancel(true)
                .setContentIntent(pendingIntent)

            val notificationId = (System.currentTimeMillis() % 100000).toInt()
            notificationManager.notify(notificationId, builder.build())
            Log.i(TAG, "Local notification displayed successfully: title=$title, id=$notificationId")
        } catch (e: Exception) {
            Log.e(TAG, "Error displaying local notification: ${e.message}", e)
        }
    }
}
