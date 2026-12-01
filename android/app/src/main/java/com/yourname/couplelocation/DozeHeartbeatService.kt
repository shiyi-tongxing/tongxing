package com.yourname.couplelocation

import android.Manifest
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/**
 * v60：Doze 穿透心跳服务 —— 解决「睡着不动手机后定位不准 + 不能截屏」。
 *
 * 根因：
 *  1) 定位前台服务只在位置变化 >10m 时回调，人睡着静止时完全没有新事件 → 对方看到的时间戳停在睡前；
 *  2) 截屏轮询是普通 Thread.sleep(6s)，Doze 低电耗模式下线程被冻结、网络被挂起 → 不再响应请求。
 *
 * 方案：
 *  - 常驻前台服务（常驻通知保活进程）；
 *  - 用 AlarmManager.setExactAndAllowWhileIdle 每 60 秒唤醒一次（这是少数能在 Doze 下触发的定时机制），
 *    Alarm 发出后由 [HeartbeatReceiver] 拉起本服务；
 *  - 每次心跳持 PARTIAL_WAKE_LOCK（保证 CPU 不睡、网络请求能发完），做两件事：
 *      a) 读 getLastKnownLocation（静止也有缓存坐标）→ SupabaseApi.reportLocation 上报心跳位置；
 *      b) 触发 ScreenCaptureService.pollOnce 查一次 pending 截屏请求。
 *  - 心跳自调度：每次执行完安排下一次 alarm，链式保持；开机由 BootReceiver 拉起。
 *
 * 说明：若用户未加入电池优化白名单，Deep Doze 下 alarm 会被系统合并到维护窗口（可能延迟数分钟）；
 * 加入白名单后（App 内「忽略电池优化」已引导）可稳定按 60 秒心跳。这是系统允许范围内最强方案。
 */
class DozeHeartbeatService : Service() {

    companion object {
        const val CHANNEL_ID = "tongxing_doze_heartbeat"
        const val NOTIF_ID = 20241201
        private const val ACTION_HEARTBEAT = "com.yourname.couplelocation.HEARTBEAT"
        private const val ALARM_REQUEST_CODE = 7301
        private const val INTERVAL_MS = 60_000L
        const val WAKELOCK_TAG = "tongxing:doze_heartbeat"

        @Volatile var isRunning = false

        /** 由外部（定位/截屏开启时）调用，确保心跳服务运行 */
        fun start(ctx: Context) {
            try {
                val i = Intent(ctx, DozeHeartbeatService::class.java)
                if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i)
                else ctx.startService(i)
            } catch (_: Exception) {}
        }

        /** 由外部（共享全部关闭时）调用，停止心跳 */
        fun stop(ctx: Context) {
            try { ctx.stopService(Intent(ctx, DozeHeartbeatService::class.java)) } catch (_: Exception) {}
        }

        /** 立即踢一次心跳（配置刚同步/收到请求时用），不必等下个周期 */
        fun kick(ctx: Context) {
            try {
                val i = Intent(ctx, DozeHeartbeatService::class.java).setAction(ACTION_HEARTBEAT)
                if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i)
                else ctx.startService(i)
            } catch (_: Exception) {}
        }
    }

    override fun onCreate() {
        super.onCreate()
        createChannel()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIF_ID, buildNotification(),
                    android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION,
                )
            } else {
                @Suppress("DEPRECATION")
                startForeground(NOTIF_ID, buildNotification())
            }
            isRunning = true
        } catch (_: Throwable) {
            isRunning = false
        }
        // 注册动态广播（Alarm 发来的心跳）
        try {
            registerReceiver(
                receiver, IntentFilter(ACTION_HEARTBEAT),
                if (Build.VERSION.SDK_INT >= 33) Context.RECEIVER_NOT_EXPORTED else 0,
            )
        } catch (_: Exception) {}
        scheduleNext()
    }

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action != ACTION_HEARTBEAT) return
            // 用 goAsync 争取更长执行窗口，配合 WakeLock
            val pending = goAsync()
            Thread {
                try { heartbeatOnce(applicationContext) }
                finally { pending.finish() }
            }.start()
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_HEARTBEAT) {
            // kick 路径：直接执行一次（Alarm 路径走 receiver）
            acquireWakeLock()
            try { heartbeatOnce(applicationContext) } finally { releaseWakeLock() }
        } else {
            scheduleNext()
        }
        // 被回收后自动重建，保持心跳链不断
        return START_STICKY
    }

    /** 单次心跳：上报位置 + 轮询截屏，全程持 WakeLock */
    private fun heartbeatOnce(ctx: Context) {
        acquireWakeLock()
        try {
            NativeConfig.reload(ctx)
            if (!NativeConfig.isReady()) {
                SupabaseApi.log(ctx, "心跳跳过：配置未就绪")
                return
            }
            // a) 位置心跳：静止时也用 lastKnown 上报，保持时间戳新鲜
            val lm = getSystemService(Context.LOCATION_SERVICE) as? LocationManager
            val last = bestLastKnown(lm)
            if (last != null) {
                val ok = SupabaseApi.reportLocation(
                    ctx,
                    last.latitude, last.longitude,
                    if (last.hasAccuracy()) last.accuracy else 0f,
                    last.provider ?: "",
                )
                if (ok) SupabaseApi.log(ctx, "心跳位置已上报 ${last.latitude},${last.longitude}")
            } else {
                SupabaseApi.log(ctx, "心跳：无缓存位置，跳过上报")
            }
            // b) 截屏轮询：Doze 下普通线程停摆，这里穿透唤醒后查一次
            ScreenCaptureService.pollOnce(ctx)
        } catch (e: Throwable) {
            SupabaseApi.log(ctx, "心跳异常: ${e.message}")
        } finally {
            scheduleNext()
            releaseWakeLock()
        }
    }

    @Suppress("MissingPermission")
    private fun bestLastKnown(lm: LocationManager?): Location? {
        if (lm == null) return null
        val fine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!fine && !coarse) return null
        var best: Location? = null
        for (p in arrayOf(LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER, LocationManager.PASSIVE_PROVIDER)) {
            try {
                val loc = lm.getLastKnownLocation(p) ?: continue
                // 过滤 (0,0) 与明显异常精度
                if (Math.abs(loc.latitude) < 0.01 && Math.abs(loc.longitude) < 0.01) continue
                if (best == null || loc.time > best.time) best = loc
            } catch (_: Exception) {}
        }
        return best
    }

    /** 链式安排下一次唤醒（setExactAndAllowWhileIdle 可穿透 Doze 低电耗） */
    private fun scheduleNext() {
        try {
            val am = getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            val pi = PendingIntent.getBroadcast(
                this, ALARM_REQUEST_CODE, Intent(ACTION_HEARTBEAT).setPackage(packageName),
                if (Build.VERSION.SDK_INT >= 23) PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
                else PendingIntent.FLAG_UPDATE_CURRENT,
            )
            val trigger = SystemClock.elapsedRealtime() + INTERVAL_MS
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, trigger, pi)
            } else {
                am.setExact(AlarmManager.ELAPSED_REALTIME_WAKEUP, trigger, pi)
            }
        } catch (_: Exception) {}
    }

    private var wakeLock: PowerManager.WakeLock? = null
    private fun acquireWakeLock() {
        try {
            if (wakeLock == null) {
                val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKELOCK_TAG)
            }
            // 超时兜底 40s，防止异常时锁一直不释放
            wakeLock?.acquire(40_000L)
        } catch (_: Exception) {}
    }

    private fun releaseWakeLock() {
        try { if (wakeLock?.isHeld == true) wakeLock?.release() } catch (_: Exception) {}
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(CHANNEL_ID, "后台保活心跳", NotificationManager.IMPORTANCE_MIN)
            ch.description = "同行正在保持后台位置与截屏可用"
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
            .setContentTitle("同行后台保活中")
            .setContentText("保持位置与截屏在锁屏后持续可用")
            .setOngoing(true)
            .setAutoCancel(false)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
        if (pi != null) builder.setContentIntent(pi)
        return builder.build()
    }

    override fun onDestroy() {
        isRunning = false
        try { unregisterReceiver(receiver) } catch (_: Exception) {}
        try {
            val am = getSystemService(Context.ALARM_SERVICE) as? AlarmManager
            val pi = PendingIntent.getBroadcast(
                this, ALARM_REQUEST_CODE, Intent(ACTION_HEARTBEAT).setPackage(packageName),
                if (Build.VERSION.SDK_INT >= 23) PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
                else PendingIntent.FLAG_UPDATE_CURRENT,
            )
            am?.cancel(pi)
        } catch (_: Exception) {}
        releaseWakeLock()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
