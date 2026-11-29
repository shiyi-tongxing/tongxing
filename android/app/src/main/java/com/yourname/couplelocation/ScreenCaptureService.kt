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
 * 关键修复：isRunning 只有在 startForeground 真正成功之后才置 true。
 * 旧实现在 onStartCommand 里无条件置 true，而 onCreate 里 startForeground 的异常被吞掉——
 * 一旦 startForeground 实际失败（通知渠道/权限/ROM 限制），服务并未真正进入前台，
 * 系统检测到「前台服务超时未调用 startForeground」会直接杀进程，表现就是截屏瞬间闪退。
 */
class ScreenCaptureService : Service() {

    companion object {
        const val CHANNEL_ID = "tongxing_screen_capture"
        const val NOTIF_ID = 20241129
        @Volatile var isRunning = false
        @Volatile var startError = ""
    }

    override fun onCreate() {
        super.onCreate()
        createChannel()
        startError = ""
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ServiceCompat.startForeground(
                    this, NOTIF_ID, buildNotification(),
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
                )
            } else {
                @Suppress("DEPRECATION")
                startForeground(NOTIF_ID, buildNotification())
            }
            // 只有真正进入前台后才标记就绪
            isRunning = true
        } catch (e: Throwable) {
            startError = "FGS_START_FAIL: " + (e.message ?: "前台服务启动失败")
            isRunning = false
            // 关键：startForeground 失败必须主动停掉服务，否则系统会因「前台服务未调用
            // startForeground」而杀掉整个进程（闪退）。
            try { stopSelf() } catch (_: Exception) {}
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // 就绪状态在 onCreate 的 startForeground 成功后已设置，这里不再无条件置 true。
        // v52：改 START_STICKY —— 服务被系统回收后自动重建，配合常驻通知保活进程，
        // 让 MediaProjection 投影对象（存于进程内存）尽量一直存活，避免每次截屏都要重新授权。
        return START_STICKY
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
            .setContentTitle("同行截屏共享已就绪")
            .setContentText("保持后台运行，对方请求时可自动截屏；点此打开")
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
