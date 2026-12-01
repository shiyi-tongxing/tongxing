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
 * 媒体投影前台服务（Android 14+ 强制要求）+ v53 常驻轮询引擎。
 *
 * 关键修复：isRunning 只有在 startForeground 真正成功之后才置 true，
 * 否则 startForeground 实际失败时系统会因「前台服务超时未调用 startForeground」杀进程（闪退）。
 *
 * v53：新增常驻轮询线程——每 6 秒查一次云端 pending 截屏请求，
 * 若对方是我伴侣且本机已开启共享，则直接截屏→上传→回执，全程不依赖 JS 层（ReactContext）。
 * 这就是「对方不点开 App 也能自动回传截图」的实现。
 */
class ScreenCaptureService : Service() {

    companion object {
        const val CHANNEL_ID = "tongxing_screen_capture"
        const val NOTIF_ID = 20241129
        @Volatile var isRunning = false
        @Volatile var startError = ""
        @Volatile private var polling = false
        private const val POLL_INTERVAL_MS = 6000L

        /** JS 通知「有授权了/配置更新了」时主动踢一次轮询，立即生效 */
        fun kick(ctx: Context) {
            if (isRunning) Thread { pollOnce(ctx.applicationContext) }.start()
        }

        private fun startPolling(ctx: Context) {
            if (polling) return
            polling = true
            Thread {
                SupabaseApi.log(ctx, "轮询服务启动")
                while (polling) {
                    try {
                        pollOnce(ctx)
                    } catch (e: Throwable) {
                        SupabaseApi.log(ctx, "轮询异常: ${e.message}")
                    }
                    try { Thread.sleep(POLL_INTERVAL_MS) } catch (_: InterruptedException) { break }
                }
                SupabaseApi.log(ctx, "轮询服务停止")
            }.start()
        }

        private fun stopPolling() { polling = false }

        /** 单次轮询：鉴权 → 查请求 → 逐个处理（v60 改为 public，供 Doze 心跳服务穿透唤醒后调用） */
        fun pollOnce(ctx: Context) {
            NativeConfig.reload(ctx)
            if (!NativeConfig.isReady()) {
                SupabaseApi.log(ctx, "轮询跳过：配置未就绪（App 尚未登录同步）")
                return
            }
            // 无授权凭证就直接跳过，不打扰用户
            if (ScreenCaptureModule.sharedProjection() == null &&
                ScreenCaptureModule.sharedResultData() == null &&
                !ScreenCaptureModule.restoreShared(ctx)
            ) {
                SupabaseApi.log(ctx, "轮询跳过：无截屏授权凭证")
                return
            }
            if (!SupabaseApi.ensureFreshToken(ctx)) {
                SupabaseApi.log(ctx, "轮询跳过：token 续期失败")
                return
            }

            val reqs = SupabaseApi.fetchPendingRequests(ctx)
            if (reqs.isEmpty()) return

            for (req in reqs) {
                // 只处理伴侣发来的请求，避免误触
                if (req.requesterId != NativeConfig.partnerId) continue

                // 本机总开关关闭 → 明确拒绝，避免对方干等
                if (!NativeConfig.enabled) {
                    SupabaseApi.respond(ctx, req.id, "declined", "对方未开启截屏共享")
                    SupabaseApi.log(ctx, "拒绝请求（开关关闭）${req.id}")
                    continue
                }

                SupabaseApi.log(ctx, "收到请求 ${req.id}，开始截屏")
                val jpeg = NativeCapture.captureJpeg(ctx)
                if (jpeg == null || jpeg.isEmpty()) {
                    SupabaseApi.respond(
                        ctx, req.id, "declined",
                        "截屏授权已失效（手机重启或进程被清理），请让对方打开 App 点「去授权」一次",
                    )
                    SupabaseApi.log(ctx, "截屏失败，已回执拒绝原因")
                    continue
                }
                val path = SupabaseApi.uploadShot(ctx, jpeg)
                if (path == null) {
                    SupabaseApi.respond(ctx, req.id, "declined", "截图上传失败，请检查网络")
                    SupabaseApi.log(ctx, "上传失败，已回执")
                    continue
                }
                if (!SupabaseApi.sendShot(ctx, path, req)) {
                    SupabaseApi.respond(ctx, req.id, "declined", "截图记录写入失败")
                    SupabaseApi.log(ctx, "写记录失败，已回执")
                    continue
                }
                SupabaseApi.respond(ctx, req.id, "accepted")
                SupabaseApi.log(ctx, "截屏回传成功 ${req.id}")
            }
        }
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
            isRunning = true
            // 真正进入前台后才启动轮询线程
            startPolling(applicationContext)
        } catch (e: Throwable) {
            startError = "FGS_START_FAIL: " + (e.message ?: "前台服务启动失败")
            isRunning = false
            try { stopSelf() } catch (_: Exception) {}
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // START_STICKY：服务被系统回收后自动重建，配合常驻通知保活进程
        return START_STICKY
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(CHANNEL_ID, "截屏共享", NotificationManager.IMPORTANCE_LOW)
            ch.description = "同行正在后台监听截屏请求并自动回传"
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
            .setContentText("后台自动响应对方的截屏请求；点此打开")
            .setOngoing(true)
            .setAutoCancel(false)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
        if (pi != null) builder.setContentIntent(pi)
        return builder.build()
    }

    override fun onDestroy() {
        isRunning = false
        stopPolling()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
