package com.yourname.couplelocation

import android.content.Context
import android.util.Base64
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.DataOutputStream
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

/**
 * v53：原生层的 Supabase REST 客户端（纯 HttpURLConnection，无第三方依赖）。
 *
 * 职责：
 *  1) ensureFreshToken()：解析 access_token 的 exp，快过期时用 refresh_token 续期并写回磁盘
 *  2) fetchPendingRequests()：查发给我的 pending 截屏请求
 *  3) uploadShot()：把 JPEG 上传到私有 bucket
 *  4) sendShot()：写一条 screen_shares 记录
 *  5) respond()：把请求标记 accepted / declined（带失败原因）
 *
 * 全部带当前用户 token，满足 RLS。
 */
object SupabaseApi {
    private const val TAG = "TongxingPoll"
    private const val CONNECT_MS = 12000
    private const val READ_MS = 20000

    /** 请求结果：状态码 + 响应体 */
    private data class Resp(val code: Int, val body: String) {
        val ok: Boolean get() = code in 200..299
    }

    private fun isoNow(): String {
        val f = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
        f.timeZone = TimeZone.getTimeZone("UTC")
        return f.format(java.util.Date())
    }

    /** 解析 JWT 的 exp（秒），用于判断是否需要续期。解析失败返回 0（当作已过期，触发续期更保守） */
    private fun tokenExp(token: String): Long {
        return try {
            val parts = token.split(".")
            if (parts.size < 2) return 0
            val payload = String(Base64.decode(parts[1], Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP), StandardCharsets.UTF_8)
            (JSONObject(payload).optLong("exp", 0) * 1000L)
        } catch (_: Throwable) { 0L }
    }

    /**
     * 确保 access_token 有效：距离过期不足 5 分钟就续期。
     * 续期用 refresh_token（POST /auth/v1/token?grant_type=refresh_token），
     * 成功后把新的 access/refresh 写回磁盘（refresh_token 会轮换）。
     */
    fun ensureFreshToken(ctx: Context): Boolean {
        NativeConfig.reload(ctx)
        val exp = tokenExp(NativeConfig.accessToken)
        val buffer = 5 * 60 * 1000L
        if (exp > System.currentTimeMillis() + buffer) return true // 还有效

        Log.d(TAG, "token 续期: exp=$exp now=${System.currentTimeMillis()}")
        val body = JSONObject().put("refresh_token", NativeConfig.refreshToken).toString()
        val resp = request(
            "POST", "${NativeConfig.url}/auth/v1/token?grant_type=refresh_token",
            body, jsonHeaders(), ctx,
        )
        if (!resp.ok) {
            Log.w(TAG, "token 续期失败: ${resp.code} ${resp.body.take(200)}")
            return false
        }
        return try {
            val o = JSONObject(resp.body)
            val at = o.getString("access_token")
            val rt = o.optString("refresh_token", NativeConfig.refreshToken)
            NativeConfig.updateTokens(ctx, at, rt)
            Log.d(TAG, "token 续期成功")
            true
        } catch (e: Throwable) {
            Log.w(TAG, "token 续期解析失败: ${e.message}")
            false
        }
    }

    private fun jsonHeaders(): Map<String, String> = mapOf(
        "apikey" to NativeConfig.anonKey,
        "Content-Type" to "application/json",
        "Authorization" to "Bearer ${NativeConfig.accessToken}",
    )

    private fun request(
        method: String,
        urlStr: String,
        body: String?,
        headers: Map<String, String>,
        ctx: Context,
    ): Resp {
        var conn: HttpURLConnection? = null
        return try {
            conn = URL(urlStr).openConnection() as HttpURLConnection
            conn.requestMethod = method
            conn.connectTimeout = CONNECT_MS
            conn.readTimeout = READ_MS
            conn.doInput = true
            headers.forEach { (k, v) -> conn!!.setRequestProperty(k, v) }
            if (body != null) {
                conn.doOutput = true
                val os = DataOutputStream(conn.outputStream)
                os.write(body.toByteArray(StandardCharsets.UTF_8))
                os.flush()
                os.close()
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.use { it.bufferedReader().readText() } ?: ""
            Resp(code, text)
        } catch (e: Throwable) {
            Log.w(TAG, "请求异常 $method $urlStr: ${e.message}")
            Resp(0, e.message ?: "")
        } finally {
            conn?.disconnect()
        }
    }

    /** 查发给我的 pending 请求（target_id = 我），按时间倒序 */
    fun fetchPendingRequests(ctx: Context): List<Req> {
        val url =
            "${NativeConfig.url}/rest/v1/screen_share_requests" +
                "?target_id=eq.${NativeConfig.myUserId}" +
                "&status=eq.pending" +
                "&select=id,requester_id,target_id,status,created_at" +
                "&order=created_at.desc&limit=5"
        val resp = request("GET", url, null, jsonHeaders(), ctx)
        if (!resp.ok) {
            Log.w(TAG, "查 pending 失败: ${resp.code} ${resp.body.take(200)}")
            return emptyList()
        }
        return try {
            val arr = JSONArray(resp.body)
            (0 until arr.length()).map { i ->
                val o = arr.getJSONObject(i)
                Req(
                    id = o.getString("id"),
                    requesterId = o.getString("requester_id"),
                    targetId = o.getString("target_id"),
                )
            }
        } catch (e: Throwable) {
            Log.w(TAG, "解析 pending 失败: ${e.message}")
            emptyList()
        }
    }

    data class Req(val id: String, val requesterId: String, val targetId: String)

    /** 上传 JPEG 到私有 bucket，返回 storage_path（含 myId 前缀，满足 Storage RLS） */
    fun uploadShot(ctx: Context, jpeg: ByteArray): String? {
        val path = "${NativeConfig.myUserId}/${System.currentTimeMillis()}-${(Math.random() * 1e6).toInt()}.jpg"
        val url = "${NativeConfig.url}/storage/v1/object/screen-shots/$path"
        var conn: HttpURLConnection? = null
        return try {
            conn = URL(url).openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.connectTimeout = CONNECT_MS
            conn.readTimeout = READ_MS
            conn.doInput = true
            conn.doOutput = true
            conn.setRequestProperty("apikey", NativeConfig.anonKey)
            conn.setRequestProperty("Authorization", "Bearer ${NativeConfig.accessToken}")
            conn.setRequestProperty("Content-Type", "image/jpeg")
            conn.setRequestProperty("x-upsert", "true")
            val os = DataOutputStream(conn.outputStream)
            os.write(jpeg)
            os.flush()
            os.close()
            val code = conn.responseCode
            if (code !in 200..299) {
                val err = conn.errorStream?.bufferedReader()?.readText()?.take(200) ?: ""
                Log.w(TAG, "上传失败: $code $err")
                null
            } else path
        } catch (e: Throwable) {
            Log.w(TAG, "上传异常: ${e.message}")
            null
        } finally {
            conn?.disconnect()
        }
    }

    /** 写一条 screen_shares 记录，把 storage_path 关联到本次请求 */
    fun sendShot(ctx: Context, storagePath: String, req: Req): Boolean {
        val payload = JSONObject()
            .put("from_id", NativeConfig.myUserId)
            .put("to_id", req.requesterId)
            .put("request_id", req.id)
            .put("storage_path", storagePath)
            .toString()
        val resp = request(
            "POST", "${NativeConfig.url}/rest/v1/screen_shares",
            payload, jsonHeaders() + ("Prefer" to "return=minimal"), ctx,
        )
        if (!resp.ok) Log.w(TAG, "写截屏记录失败: ${resp.code} ${resp.body.take(200)}")
        return resp.ok
    }

    /**
     * v60：Doze 心跳上报位置。
     * 设备静止不动时 LocationManager 不会回调（minDist 限制），且 Doze 会冻结线程与网络。
     * 心跳服务用 AlarmManager+WakeLock 定时唤醒后调用本方法，把「最后已知位置 + 当前时间」
     * 直接写进 locations 表，让对方看到持续更新的时间戳（否则对方看到的时间停在睡前）。
     * 字段与 JS 层 publishLocation 完全一致，满足 locations 表 RLS（user_id=auth.uid()）。
     */
    fun reportLocation(
        ctx: Context,
        lat: Double,
        lng: Double,
        accuracy: Float,
        provider: String,
    ): Boolean {
        if (!ensureFreshToken(ctx)) {
            Log.w(TAG, "心跳上报跳过：token 续期失败")
            return false
        }
        val payload = JSONObject()
            .put("user_id", NativeConfig.myUserId)
            .put("latitude", lat)
            .put("longitude", lng)
            .put("accuracy", if (accuracy.isFinite()) accuracy.toDouble() else JSONObject.NULL)
            .put("altitude", JSONObject.NULL)
            .put("speed", 0.0)
            .put("battery_level", batteryPercent(ctx))
            .put("recorded_at", isoNow())
        val resp = request(
            "POST", "${NativeConfig.url}/rest/v1/locations",
            payload.toString(), jsonHeaders() + ("Prefer" to "return=minimal"), ctx,
        )
        if (!resp.ok) Log.w(TAG, "心跳上报失败: ${resp.code} ${resp.body.take(200)}")
        return resp.ok
    }

    /** 读取当前电量百分比，失败返回 null（不影响上报） */
    private fun batteryPercent(ctx: Context): Int? = try {
        val filter = android.content.IntentFilter(android.content.Intent.ACTION_BATTERY_CHANGED)
        val stub = ctx.registerReceiver(null, filter)
        val level = stub?.getIntExtra("level", -1) ?: -1
        val scale = stub?.getIntExtra("scale", 100) ?: 100
        if (level >= 0 && scale > 0) (level * 100 / scale) else null
    } catch (_: Throwable) { null }

    /** 回执请求状态。errorMsg 非空时一并写入（RLS 允许 target 更新） */
    fun respond(ctx: Context, reqId: String, status: String, errorMsg: String? = null): Boolean {
        val o = JSONObject()
            .put("status", status)
            .put("responded_at", isoNow())
        if (errorMsg != null) o.put("error_msg", errorMsg.take(200))
        val resp = request(
            "PATCH", "${NativeConfig.url}/rest/v1/screen_share_requests?id=eq.$reqId",
            o.toString(), jsonHeaders() + ("Prefer" to "return=minimal"), ctx,
        )
        if (!resp.ok) Log.w(TAG, "回执失败: ${resp.code} ${resp.body.take(200)}")
        return resp.ok
    }

    /** 读取已有日志（供 App「日志」按钮展示原生轮询过程） */
    fun readLog(ctx: Context): String = try {
        java.io.File(ctx.applicationContext.filesDir, "native_poll.log")
            .takeIf { it.exists() }?.readText()?.take(4000) ?: ""
    } catch (_: Throwable) { "" }

    fun log(ctx: Context, msg: String) {
        try {
            java.io.File(ctx.applicationContext.filesDir, "native_poll.log")
                .appendText("${isoNow()} $msg\n")
        } catch (_: Throwable) {}
        Log.d(TAG, msg)
    }
}
