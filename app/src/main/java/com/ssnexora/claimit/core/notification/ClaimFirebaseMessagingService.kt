package com.ssnexora.claimit.core.notification

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import android.util.Log
import androidx.core.app.NotificationCompat
import com.ssnexora.claimit.MainActivity
import com.ssnexora.claimit.R
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.database.FirebaseDatabase
import com.google.firebase.database.ServerValue
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

class ClaimFirebaseMessagingService : FirebaseMessagingService() {

    private val TAG = "ClaimFCMService"

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        Log.i(TAG, "Refreshed FCM token received: $token")
        if (com.ssnexora.claimit.BuildConfig.DEBUG) {
            Log.d("CLAIMIT_FCM", "FCM_TOKEN=$token")
        }
        sendRegistrationToServer(token)
    }

    private fun sendRegistrationToServer(token: String) {
        try {
            val authUser = FirebaseAuth.getInstance().currentUser ?: return
            val deviceId = Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID) ?: "device_default"
            val rtdb = try {
                FirebaseDatabase.getInstance("https://claimit-322b5-default-rtdb.asia-southeast1.firebasedatabase.app")
            } catch (_: Exception) {
                FirebaseDatabase.getInstance()
            }

            val tokenMap = mapOf(
                "token" to token,
                "userId" to authUser.uid,
                "organizationId" to "lpu_main_campus",
                "updatedAt" to ServerValue.TIMESTAMP
            )

            rtdb.reference.child("fcmTokens").child(authUser.uid).child(deviceId).setValue(tokenMap)
        } catch (e: Exception) {
            Log.w(TAG, "Failed to save FCM token on token refresh: ${e.message}")
        }
    }

    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        super.onMessageReceived(remoteMessage)

        val title = remoteMessage.notification?.title
            ?: remoteMessage.data["title"]
            ?: "ClaimIT Notification"
        val body = remoteMessage.notification?.body
            ?: remoteMessage.data["message"]
            ?: remoteMessage.data["body"]
            ?: "New update on ClaimIT"

        val itemId = remoteMessage.data["itemId"] ?: ""
        val claimId = remoteMessage.data["claimId"] ?: ""
        val type = remoteMessage.data["type"] ?: ""

        showNotification(title, body, itemId, claimId, type)
    }

    private fun showNotification(
        title: String,
        body: String,
        itemId: String,
        claimId: String,
        type: String
    ) {
        NotificationHelper.showNotification(
            context = this,
            title = title,
            body = body,
            itemId = itemId,
            claimId = claimId,
            type = type
        )
    }
}

