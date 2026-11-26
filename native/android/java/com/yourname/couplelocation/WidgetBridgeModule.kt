package com.yourname.couplelocation

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * 供 JS 层 WidgetBridge 调用：写入 SharedPreferences + 刷新桌面小组件。
 * 复制路径：android/app/src/main/java/com/yourname/couplelocation/
 */
class WidgetBridgeModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {

    override fun getName(): String = "WidgetBridge"

    private val prefs: SharedPreferences
        get() = ctx.getSharedPreferences("couple_location_widget", Context.MODE_PRIVATE)

    @ReactMethod
    fun writeSnapshot(json: String, promise: Promise) {
        prefs.edit().putString("partner_snapshot", json).apply()
        promise.resolve(null)
    }

    @ReactMethod
    fun readSnapshot(promise: Promise) {
        promise.resolve(prefs.getString("partner_snapshot", null))
    }

    @ReactMethod
    fun clearSnapshot(key: String, promise: Promise) {
        val k = if (key.isEmpty()) "partner_snapshot" else key
        prefs.edit().remove(k).apply()
        promise.resolve(null)
    }

    @ReactMethod
    fun refreshWidgets(promise: Promise) {
        notifyWidgets()
        promise.resolve(null)
    }

    // 真正的常驻通知在 Android 上由 JS 层 expo-notifications 处理
    @ReactMethod
    fun updateNotification(json: String, promise: Promise) {
        promise.resolve(null)
    }

    @ReactMethod
    fun clearNotification(promise: Promise) {
        promise.resolve(null)
    }

    companion object {
        fun notifyWidgets(context: Context) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(
                ComponentName(context, CoupleLocationWidget::class.java)
            )
            val intent = Intent(AppWidgetManager.ACTION_APPWIDGET_UPDATE).apply {
                putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids)
                `package` = context.packageName
            }
            context.sendBroadcast(intent)
        }
    }

    private fun notifyWidgets() = notifyWidgets(ctx)
}
