package com.ssnexora.claimit

import android.app.Application
import android.util.Log
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.firebase.messaging.FirebaseMessaging

class ClaimITApplication : Application() {

    override fun onCreate() {
        super.onCreate()
        instance = this
        subscribeToNotificationTopics()
        logFcmTokenOnStartup()
    }

    private fun subscribeToNotificationTopics() {
        try {
            FirebaseMessaging.getInstance().subscribeToTopic("lpu_main_campus")
                .addOnCompleteListener { task ->
                    if (task.isSuccessful) {
                        Log.i("ClaimITApp", "Subscribed to FCM topic: lpu_main_campus")
                    } else {
                        Log.w("ClaimITApp", "Failed to subscribe to FCM topic: lpu_main_campus", task.exception)
                    }
                }
        } catch (e: Exception) {
            Log.w("ClaimITApp", "Error subscribing to FCM topic", e)
        }
    }

    private fun logFcmTokenOnStartup() {
        try {
            val playServicesAvailability = GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(this)
            if (playServicesAvailability != ConnectionResult.SUCCESS) {
                if (BuildConfig.DEBUG) {
                    Log.e("CLAIMIT_FCM", "Google Play Services unavailable. Code: $playServicesAvailability")
                }
                return
            }

            FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
                try {
                    if (!task.isSuccessful) {
                        Log.e("CLAIMIT_FCM", "Fetching FCM registration token failed", task.exception)
                        return@addOnCompleteListener
                    }

                    val token = task.result
                    if (BuildConfig.DEBUG && !token.isNullOrBlank()) {
                        Log.d("CLAIMIT_FCM", "FCM_TOKEN=$token")
                    }
                } catch (e: Exception) {
                    Log.e("CLAIMIT_FCM", "Error processing FCM token result", e)
                }
            }
        } catch (e: Exception) {
            Log.e("CLAIMIT_FCM", "Failed to retrieve FCM registration token on startup", e)
        }
    }

    companion object {
        lateinit var instance: ClaimITApplication
            private set
    }
}
