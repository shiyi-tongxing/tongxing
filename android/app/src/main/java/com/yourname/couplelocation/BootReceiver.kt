package com.yourname.couplelocation

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build

/**
 * 开机 / 应用升级后自动拉起后台定位服务。
 * 用户已开启自启动 + 电池白名单，配合此接收器实现「重启后依然持续更新位置」。
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action == Intent.ACTION_BOOT_COMPLETED ||
            action == Intent.ACTION_MY_PACKAGE_REPLACED ||
            action == "android.intent.action.QUICKBOOT_POWERON"
        ) {
            try {
                val i = Intent(context, LocationForegroundService::class.java)
                if (Build.VERSION.SDK_INT >= 26) {
                    context.startForegroundService(i)
                } else {
                    context.startService(i)
                }
            } catch (_: Exception) {}
            // v53：开机后也拉起截屏轮询服务。
            // 注意：MediaProjection 授权 token 在重启后必然失效（Android 系统限制），
            // 服务会启动并等待用户重新授权一次；这不是代码能绕过的。
            try {
                val s = Intent(context, ScreenCaptureService::class.java)
                if (Build.VERSION.SDK_INT >= 26) {
                    context.startForegroundService(s)
                } else {
                    context.startService(s)
                }
            } catch (_: Exception) {}
            // v60：开机后拉起 Doze 穿透心跳服务（每60秒唤醒上报位置+轮询截屏）
            try { DozeHeartbeatService.start(context) } catch (_: Exception) {}
        }
    }
}
