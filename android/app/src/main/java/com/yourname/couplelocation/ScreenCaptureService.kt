package com.yourname.couplelocation

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat

/**
 * 媒体投影前台服务（Android 14+ 强制要求）。
 *
 * 从 Android 14 (API 34) 起，调用 MediaProjectionManager.getMediaProjection() 时，
 * App 必须有一个正在运行、且 foregroundServiceType 包含 mediaProjection 的前台服务，
 * 否则抛出 SecurityException: "Media projections require a foreground service of type
 * ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION"。
 *
 * 生命周期：截屏前 startForegroundService() 启动 → startForeground() 后把 isRunning 置 true，
 * JS 侧轮询到就绪再调用 getMediaProjection() → 截屏完成后 stopService()。
 * 服务短生命周期，不常驻，仅截屏那几秒显示一条低优先级通知。
 */
class ScreenCaptureService : Service() {

    companion object {
        const val CHANNEL_ID = "tongxing_screen_capture"
        const val NOTIF_ID = 20241129
        @Volatile var isRunning = false
    }

    override fun onCreate() {
        super.onCreate()
        createChannel()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ServiceCompat.startForeground(
                    this, NOTIF_ID, buildNotification(),
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
                )
            } else {
                startForeground(NOTIF_ID, buildNotification())
            }
        } catch (_: Exception) {}
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        isRunning = true
        // 不常驻：截屏结束由 ScreenCaptureModule 主动 stopService
        return START_NOT_STICKY
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(CHANNEL_ID, "截屏共享", NotificationManager.IMPORTANCE_LOW)
            ch.description = "同行正在截取屏幕并发送给伴侣"
            ch.setSound(null, null)
            ch.enableVibration(false)
            getSystemService(NotificationManager::class.java)?.createNotificationChannel(ch)
        }
    }

    private fun buildNotification(): Notification {
        val launch = packageManager.getLaunchIntentForPackage(packageName)
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M)
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        else PendingIntent.FLAG_UPDATE_CURRENT
        val pi = launch?.let { PendingIntent.getActivity(this, 0, it, flags) }

        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.notification_icon)
            .setContentTitle("同行正在共享屏幕")
            .setContentText("截图中，稍后自动结束")
            .setOngoing(true)
            .setAutoCancel(false)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
        if (pi != null) builder.setContentIntent(pi)
        return builder.build()
    }

    override fun onDestroy() {
        isRunning = false
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
