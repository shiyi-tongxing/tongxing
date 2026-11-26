package com.yourname.couplelocation

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import org.json.JSONObject

/**
 * 同行 · Android 桌面小组件。
 * 复制路径：android/app/src/main/java/com/yourname/couplelocation/
 */
class CoupleLocationWidget : AppWidgetProvider() {

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray
    ) {
        for (id in appWidgetIds) {
            val views = RemoteViews(context.packageName, R.layout.couple_widget_layout)
            applyData(context, views)
            applyClick(context, views)
            appWidgetManager.updateAppWidget(id, views)
        }
    }

    private fun applyData(context: Context, views: RemoteViews) {
        val prefs = context.getSharedPreferences("couple_location_widget", Context.MODE_PRIVATE)
        val raw = prefs.getString("partner_snapshot", null)

        if (raw.isNullOrEmpty()) {
            views.setTextViewText(R.id.widget_name, "同行")
            views.setTextViewText(R.id.widget_place, "等待伴侣共享位置…")
            views.setTextViewText(R.id.widget_stay, "添加小组件后自动显示")
            views.setTextViewText(R.id.widget_time, "")
            return
        }

        try {
            val o = JSONObject(raw)
            val name = o.optString("name", "TA")
            val emoji = o.optString("avatarEmoji", "❤️")
            val place = o.optString("placeText", "位置更新中")
            val stay = o.optString("stayText", "刚刚到达")
            val time = o.optString("timeText", "")
            val live = o.optBoolean("isLive", false)

            views.setTextViewText(R.id.widget_name, "$emoji $name" + if (live) " · 实时" else "")
            views.setTextViewText(R.id.widget_place, place)
            views.setTextViewText(R.id.widget_stay, "已停留 $stay")
            views.setTextViewText(R.id.widget_time, "更新于 $time")
        } catch (e: Exception) {
            views.setTextViewText(R.id.widget_name, "同行")
            views.setTextViewText(R.id.widget_place, "数据解析失败，请打开 APP 刷新")
            views.setTextViewText(R.id.widget_stay, "")
            views.setTextViewText(R.id.widget_time, "")
        }
    }

    private fun applyClick(context: Context, views: RemoteViews) {
        val intent = context.packageManager.getLaunchIntentForPackage(context.packageName)?.apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        } ?: Intent(Intent.ACTION_MAIN).apply { addCategory(Intent.CATEGORY_LAUNCHER) }

        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val pi = PendingIntent.getActivity(context, 0, intent, flags)
        views.setOnClickPendingIntent(R.id.widget_root, pi)
    }
}
