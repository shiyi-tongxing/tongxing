package com.yourname.couplelocation

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Parcel
import android.util.Base64
import android.util.DisplayMetrics
import android.view.Display
import android.view.WindowManager
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.ByteArrayOutputStream
import java.io.File

/**
 * 安卓端截屏模块：MediaProjection 截取整个屏幕（含其他 App），压缩成 JPEG base64 回传 JS。
 *
 * 授权策略：首次调用 requestPermission 弹系统授权框；拿到 resultCode+Intent 后在本进程缓存。
 *
 * 关键修复（v47，根治反复闪退）：
 * 1) 投影对象【长期缓存复用】，不再每次截屏 stop。此前每次截屏结束都 projection.stop()，
 *    但 resultData（授权 token）被反复用于 getMediaProjection —— token 一次消费后再次使用，
 *    底层 createVirtualDisplay 会在 native 层 SIGSEGV，Java 的 try/catch 和
 *    UncaughtExceptionHandler 都抓不住，表现就是「闪退且日志为空」。
 * 2) ImageReader 用 RGBA_8888 + 手动 Bitmap.compress(JPEG)，规避部分机型 JPEG plane
 *    buffer 读取时的 native 崩溃。
 * 3) 加【步骤探针】写独立文件 capture_probe.log，每步记录；native 崩溃后下次打开 App
 *    点「日志」能看到崩溃前最后一步，精准定位。
 * 4) 注册 MediaProjection.Callback，系统主动停止投影(onStop)时清空缓存要求重新授权。
 */
class ScreenCaptureModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext), ActivityEventListener {

    companion object {
        private const val REQ_CODE = 20240
        private const val TAG = "ScreenCapture"
        private const val PREFS = "tongxing_screen_capture"
        private const val K_CODE = "result_code"
        private const val K_DATA = "result_data"
        private const val K_AUTH_AT = "auth_at"
        // 授权凭证（内存）
        @Volatile private var resultCode: Int = 0
        @Volatile private var resultData: Intent? = null
        // 缓存的投影对象：一次创建，长期复用，绝不因单张截屏而 stop
        @Volatile private var cachedProjection: MediaProjection? = null
        // 最近一次授权/截屏失败的真实原因
        @Volatile private var lastError: String = ""
        // 全局并发闸门
        private val captureLock = Any()
        @Volatile private var captureBusy = false

        /**
         * 把系统授权凭证落地到磁盘。进程被系统清理后，内存变量丢失，
         * 但下次捕获可从这里恢复，无需用户再次点系统授权框。
         * Intent 通过 Parcel marshall 成字节再 base64 存储（含 MediaProjection token）。
         */
        private fun persistCredential(ctx: android.content.Context, code: Int, data: Intent) {
            try {
                val parcel = Parcel.obtain()
                data.writeToParcel(parcel, 0)
                val bytes = parcel.marshall()
                parcel.recycle()
                ctx.getSharedPreferences(PREFS, android.content.Context.MODE_PRIVATE)
                    .edit()
                    .putInt(K_CODE, code)
                    .putString(K_DATA, android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP))
                    .putLong(K_AUTH_AT, System.currentTimeMillis())
                    .apply()
            } catch (_: Throwable) {}
        }

        /** 从磁盘恢复凭证到内存。成功返回 true。 */
        private fun restoreCredential(ctx: android.content.Context): Boolean {
            if (resultData != null) return true
            return try {
                val prefs = ctx.getSharedPreferences(PREFS, android.content.Context.MODE_PRIVATE)
                val code = prefs.getInt(K_CODE, 0)
                val b64 = prefs.getString(K_DATA, null) ?: return false
                val bytes = android.util.Base64.decode(b64, android.util.Base64.NO_WRAP)
                val parcel = Parcel.obtain()
                parcel.unmarshall(bytes, 0, bytes.size)
                parcel.setDataPosition(0)
                val data = Intent.CREATOR.createFromParcel(parcel)
                parcel.recycle()
                resultCode = code
                resultData = data
                true
            } catch (_: Throwable) {
                false
            }
        }

        /** 清空磁盘凭证（用户主动「重授权」时调用） */
        private fun clearCredential(ctx: android.content.Context) {
            try {
                ctx.getSharedPreferences(PREFS, android.content.Context.MODE_PRIVATE)
                    .edit().remove(K_CODE).remove(K_DATA).remove(K_AUTH_AT).apply()
            } catch (_: Throwable) {}
        }

        // ====================================================================
        // v53：供原生常驻轮询服务 (ScreenCaptureService) 共享投影与凭证。
        // 关键：MediaProjection 授权 token 是一次性的，模块与服务必须共用同一个
        // 投影对象，绝不能各自 getMediaProjection，否则 native 层崩溃。
        // ====================================================================

        /** 取共享投影（可能为空） */
        fun sharedProjection(): MediaProjection? = cachedProjection

        /** 设置共享投影——服务恢复凭证后创建投影，写回这里供模块复用 */
        fun setSharedProjection(p: MediaProjection?, ctx: android.content.Context) {
            cachedProjection = p
            if (p != null) {
                try {
                    p.registerCallback(object : MediaProjection.Callback() {
                        override fun onStop() {
                            cachedProjection = null
                            lastError = "PROJECTION_STOPPED: 投影被系统停止，下次截屏将自动恢复"
                        }
                    }, Handler(Looper.getMainLooper()))
                } catch (_: Exception) {}
            }
        }

        fun sharedResultCode(): Int = resultCode
        fun sharedResultData(): Intent? = resultData

        /** 服务侧从磁盘恢复凭证到内存（与模块共用同一份） */
        fun restoreShared(ctx: android.content.Context): Boolean = restoreCredential(ctx)

        /** 服务侧清空失效凭证 */
        fun clearShared(ctx: android.content.Context) = clearCredential(ctx)

        /** 服务侧写步骤探针到独立日志（与模块共用一个文件） */
        fun probeStep(ctx: android.content.Context, step: String) {
            try {
                File(ctx.filesDir, "capture_probe.log")
                    .appendText("${System.currentTimeMillis()} $step\n")
            } catch (_: Exception) {}
        }

        /** 服务侧记录最近一次错误 */
        fun setLastError(msg: String) { lastError = msg }
    }

    private var pendingPromise: Promise? = null
    private val mainHandler = Handler(Looper.getMainLooper())

    init {
        reactContext.addActivityEventListener(this)
    }

    override fun getName(): String = "ScreenCapture"

    // ---------- 步骤探针：native 崩溃抓不到堆栈，靠它记录最后走到哪一步 ----------
    private fun resetProbe() {
        try { File(reactContext.filesDir, "capture_probe.log").writeText("") } catch (_: Exception) {}
    }

    private fun probe(step: String) {
        try {
            File(reactContext.filesDir, "capture_probe.log")
                .appendText("${System.currentTimeMillis()} $step\n")
        } catch (_: Exception) {}
    }

    /** 本设备是否具备截屏能力：安卓 5.0+ 支持 MediaProjection，恒为 true */
    @ReactMethod
    fun isAvailable(promise: Promise) {
        promise.resolve(Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP)
    }

    /**
     * v53：JS 登录成功后把 Supabase 配置与当前会话凭证同步给原生层。
     * 原生常驻服务凭此独立鉴权、轮询请求、回传截图，完全不依赖 JS 层是否存活。
     * 这是「不点开 App 也能自动截屏」的关键：凭证落地到磁盘，服务被系统重建也能恢复。
     */
    @ReactMethod
    fun syncConfig(
        url: String,
        anonKey: String,
        accessToken: String,
        refreshToken: String,
        myUserId: String,
        partnerId: String,
        enabled: Boolean,
        partnerName: String,
    ) {
        try {
            NativeConfig.save(
                reactContext, url, anonKey, accessToken, refreshToken,
                myUserId, partnerId, enabled, partnerName,
            )
        } catch (_: Throwable) {}
    }

    /** v53：只更新「允许共享」开关（用户在截屏页切换时同步给原生） */
    @ReactMethod
    fun setAutoEnabled(enabled: Boolean) {
        NativeConfig.setEnabled(reactContext, enabled)
    }

    /**
     * v53：JS 切前台时先从原生读取「已被原生续期过的最新凭证」。
     * 原因：App 后台期间原生会 refresh token（refresh_token 会轮换），JS 手里的旧 token 已失效。
     * 若 JS 直接用旧 token 覆盖原生，会触发重新登录换 user → 配对错乱。
     * JS 读到最新凭证后注入回 supabase session，两边统一用同一份，彻底消除竞态。
     */
    @ReactMethod
    fun getTokens(promise: Promise) {
        try {
            NativeConfig.reload(reactContext)
            val o = org.json.JSONObject()
            o.put("accessToken", NativeConfig.accessToken)
            o.put("refreshToken", NativeConfig.refreshToken)
            o.put("myUserId", NativeConfig.myUserId)
            promise.resolve(o.toString())
        } catch (e: Throwable) {
            promise.resolve("")
        }
    }

    /** v53：让用户手动触发一次原生轮询（授权成功后立即生效，不必等下个周期） */
    @ReactMethod
    fun kickPolling() {
        ScreenCaptureService.kick(reactContext.applicationContext)
        // v60：配置同步后立即触发一次 Doze 心跳（确保心跳服务已随共享开启而运行）
        DozeHeartbeatService.kick(reactContext.applicationContext)
    }

    /**
     * v52：App 冷启动 / 进入截屏页时调用，若有磁盘凭证则预热常驻服务与投影，
     * 让进程存活期间免授权。无凭证时静默返回，不打扰用户。
     */
    @ReactMethod
    fun warmUp(promise: Promise) {
        val hasCred = resultData != null || cachedProjection != null || restoreCredential(reactContext)
        if (hasCred && cachedProjection == null) warmupProjection()
        promise.resolve(hasCred)
    }

    /** 是否已经拿到投影授权。内存凭证、缓存投影、磁盘凭证三者有其一即算已授权。 */
    @ReactMethod
    fun hasPermission(promise: Promise) {
        val ok = resultData != null || cachedProjection != null || restoreCredential(reactContext)
        promise.resolve(ok)
    }

    /** 首次请求屏幕捕获授权：弹系统对话框 */
    @ReactMethod
    fun requestPermission(promise: Promise) {
        try {
            val activity = reactContext.currentActivity
            if (activity == null) {
                Companion.lastError = "NO_ACTIVITY: 无法获取界面，请打开 App 后重试"
                promise.reject("NO_ACTIVITY", Companion.lastError)
                return
            }
            if (resultData != null || restoreCredential(reactContext)) {
                Companion.lastError = ""
                promise.resolve(true)
                return
            }
            pendingPromise?.let {
                try { it.reject("SUPERSEDED", "授权请求已被新的请求取代") } catch (_: Exception) {}
            }
            Companion.lastError = ""
            pendingPromise = promise
            val mpm = reactContext.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            val intent = mpm.createScreenCaptureIntent()
            activity.startActivityForResult(intent, REQ_CODE)
        } catch (e: Exception) {
            Companion.lastError = "AUTH_ERROR: " + (e.message ?: "请求授权失败")
            promise.reject("ERROR", Companion.lastError)
        }
    }

    override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode != REQ_CODE) return
        val p = pendingPromise ?: return
        pendingPromise = null
        if (resultCode == Activity.RESULT_OK && data != null) {
            Companion.resultCode = resultCode
            Companion.resultData = data
            Companion.lastError = ""
            persistCredential(reactContext, resultCode, data)
            p.resolve(true)
            // v52：授权成功后立即预热——启动常驻前台服务并创建投影对象长期持有。
            // 只要进程不被杀、投影不被系统 stop，后续所有截屏复用同一投影，无需再授权。
            warmupProjection()
        } else {
            Companion.lastError = if (resultCode == Activity.RESULT_CANCELED)
                "CANCELED: 系统授权框被取消，请在弹窗点「立即开始」"
            else "NO_DATA: 系统未返回授权数据，请重试"
            p.resolve(false)
        }
    }

    override fun onNewIntent(intent: Intent) {}

    /**
     * v52 常驻保活：授权成功后立即在后台启动前台服务并创建投影对象长期持有。
     * 关键：MediaProjection 的授权 token 一次性，但拿到的投影对象可反复使用；
     * 只要进程存活、投影未被系统 stop，之后每次截屏都复用，不再弹授权框。
     * 放到后台线程执行，因为 startCaptureForegroundService 内有阻塞等待。
     */
    private fun warmupProjection() {
        Thread {
            synchronized(captureLock) {
                if (cachedProjection == null) {
                    try {
                        probe("WARMUP_BEGIN")
                        if (!startCaptureForegroundService()) {
                            probe("WARMUP_FGS_FAIL")
                        } else {
                            val data = Companion.resultData
                            if (data == null) {
                                probe("WARMUP_NO_DATA")
                            } else {
                                val mpm = reactContext.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
                                val p = try {
                                    mpm.getMediaProjection(Companion.resultCode, data)
                                } catch (sec: SecurityException) {
                                    // 预热阶段 token 失效：清凭证，等下次截屏明确提示重授权
                                    clearCredential(reactContext)
                                    Companion.resultData = null
                                    probe("WARMUP_TOKEN_EXPIRED")
                                    null
                                }
                                if (p != null) {
                                    registerStopCallback(p)
                                    cachedProjection = p
                                    probe("WARMUP_OK 投影已常驻")
                                }
                            }
                        }
                    } catch (e: Throwable) {
                        probe("WARMUP_FAIL ${e.message}")
                    }
                }
            }
        }.start()
    }

    /** 注册投影被系统停止时的回调：只清内存投影，保留磁盘凭证供下次恢复 */
    private fun registerStopCallback(p: MediaProjection) {
        try {
            p.registerCallback(object : MediaProjection.Callback() {
                override fun onStop() {
                    cachedProjection = null
                    Companion.lastError = "PROJECTION_STOPPED: 投影被系统停止，下次截屏将自动恢复"
                }
            }, mainHandler)
        } catch (_: Exception) {}
    }

    /** 读取最近一次授权/截屏失败的真实原因，供 UI 精确提示 */
    @ReactMethod
    fun getLastCaptureError(promise: Promise) {
        promise.resolve(Companion.lastError)
    }

    /**
     * 读取诊断日志：崩溃堆栈 + 截屏步骤探针。
     * native 层 SIGSEGV 时 Java UncaughtExceptionHandler 抓不到，但探针落地了，
     * 用户下次打开点「日志」就能看到崩溃前最后一步。
     */
    @ReactMethod
    fun getCrashLog(promise: Promise) {
        val sb = StringBuilder()
        try {
            val crash = File(reactContext.filesDir, "crash.log")
            if (crash.exists()) {
                sb.append("[崩溃堆栈]\n").append(crash.readText().take(3000))
            }
            val probe = File(reactContext.filesDir, "capture_probe.log")
            if (probe.exists() && probe.length() > 0) {
                if (sb.isNotEmpty()) sb.append("\n\n")
                sb.append("[截屏步骤·最后一步即崩溃点]\n").append(probe.readText().take(1500))
            }
            if (Companion.lastError.isNotEmpty()) {
                if (sb.isNotEmpty()) sb.append("\n\n")
                sb.append("[最近一次错误]\n").append(Companion.lastError)
            }
            // v53：原生常驻轮询日志（自动截屏全流程）
            val poll = SupabaseApi.readLog(reactContext)
            if (poll.isNotEmpty()) {
                if (sb.isNotEmpty()) sb.append("\n\n")
                sb.append("[原生自动截屏日志]\n").append(poll)
            }
        } catch (_: Exception) {}
        promise.resolve(sb.toString())
    }

    /** 清除崩溃日志 + 探针 */
    @ReactMethod
    fun clearCrashLog() {
        try { File(reactContext.filesDir, "crash.log").delete() } catch (_: Exception) {}
        try { File(reactContext.filesDir, "capture_probe.log").delete() } catch (_: Exception) {}
    }

    /**
     * 主动释放投影授权（设置里「重新授权」时用）。
     * 注意：只有这里才会 stop 投影 —— 因为这是明确的整体放弃，之后会重新走授权拿到新 token。
     */
    @ReactMethod
    fun release() {
        try { cachedProjection?.stop() } catch (_: Exception) {}
        cachedProjection = null
        Companion.resultData = null
        Companion.resultCode = 0
        Companion.lastError = ""
        clearCredential(reactContext)
        stopCaptureForegroundService()
    }

    /**
     * 截取当前屏幕，返回 JPEG 的 base64 字符串。
     */
    @ReactMethod
    fun capture(maxWidth: Double, quality: Double, promise: Promise) {
        synchronized(captureLock) {
            if (captureBusy) {
                Companion.lastError = "BUSY: 上一次截屏尚未结束，请稍后重试"
                promise.reject("BUSY", Companion.lastError)
                return
            }
            captureBusy = true
        }
        resetProbe()
        probe("BEGIN")
        try {
            doCapture(maxWidth, quality, promise)
        } catch (e: Throwable) {
            probe("SCHEDULE_FAIL ${e.message}")
            captureBusy = false
            Companion.lastError = "SCHEDULE_FAIL: " + (e.message ?: "截屏调度失败")
            try { promise.reject("ERROR", Companion.lastError) } catch (_: Exception) {}
        }
    }

    /** 执行真正的截屏，所有 native 资源在方法内闭环创建与释放 */
    private fun doCapture(maxWidth: Double, quality: Double, promise: Promise) {
        var reader: ImageReader? = null
        var vd: VirtualDisplay? = null
        val settled = java.util.concurrent.atomic.AtomicBoolean(false)
        val released = java.util.concurrent.atomic.AtomicBoolean(false)

        // 资源释放统一 post 到主线程，与 ImageReader 回调串行。
        // v52 关键：只释放本次截屏的 vd/reader；【不 stop 投影、不停前台服务】——
        // 两者都要长期常驻，进程存活期间后续截屏零授权复用。仅用户主动「重新授权」(release) 才停。
        fun scheduleRelease() {
            mainHandler.post {
                if (!released.compareAndSet(false, true)) return@post
                try { reader?.setOnImageAvailableListener(null, null) } catch (_: Exception) {}
                try { vd?.release() } catch (_: Exception) {}
                try { reader?.close() } catch (_: Exception) {}
                probe("RELEASED (投影与服务常驻)")
                captureBusy = false
            }
        }
        fun resolveOnce(b64: String) {
            if (settled.compareAndSet(false, true)) {
                Companion.lastError = ""
                probe("DONE b64len=${b64.length}")
                promise.resolve(b64)
                scheduleRelease()
            }
        }
        fun rejectOnce(code: String, msg: String) {
            if (settled.compareAndSet(false, true)) {
                Companion.lastError = "$code: $msg"
                probe("FAIL $code $msg")
                promise.reject(code, msg)
                scheduleRelease()
            }
        }

        try {
            // Android 14+：getMediaProjection() 之前必须已有 mediaProjection 前台服务在运行
            if (!startCaptureForegroundService()) {
                rejectOnce("FGS_FAIL", Companion.lastError.ifEmpty { "截屏服务启动失败" })
                return
            }
            probe("FGS_OK")

            // 投影：优先复用缓存，没有才新建（一次授权，长期复用）
            var projection = cachedProjection
            if (projection == null) {
                // 进程被系统清理后内存凭证丢失，先从磁盘恢复（避免每次都要重新授权）
                if (Companion.resultData == null) restoreCredential(reactContext)
                val data = Companion.resultData
                if (data == null) {
                    rejectOnce("NO_PERMISSION", "尚未获得系统截屏授权，请点「去授权」")
                    return
                }
                val mpm = reactContext.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
                try {
                    projection = mpm.getMediaProjection(Companion.resultCode, data)
                } catch (sec: SecurityException) {
                    // Android 14+：手机重启后旧的授权 token 失效，getMediaProjection 抛 SecurityException。
                    // 此时必须清掉磁盘的失效凭证并明确要求重新授权，不能对着坏 token 反复崩溃。
                    clearCredential(reactContext)
                    Companion.resultData = null
                    Companion.resultCode = 0
                    rejectOnce("TOKEN_EXPIRED", "截屏授权已失效（手机重启所致），请点「去授权」重新授权一次")
                    return
                }
                // 系统主动停止投影时只清内存投影，保留磁盘凭证供下次自动恢复
                registerStopCallback(projection!!)
                cachedProjection = projection
                probe("PROJECTION_NEW")
            } else {
                probe("PROJECTION_REUSE")
            }
            Companion.lastError = ""

            val wm = reactContext.getSystemService(Context.WINDOW_SERVICE) as WindowManager
            val display: Display = wm.defaultDisplay
            val metrics = DisplayMetrics()
            @Suppress("DEPRECATION")
            display.getRealMetrics(metrics)
            val fullW = metrics.widthPixels
            val fullH = metrics.heightPixels
            val density = metrics.densityDpi

            val targetW = if (maxWidth > 0 && fullW > maxWidth) maxWidth.toInt() else fullW
            val scale = if (fullW > 0) targetW.toFloat() / fullW.toFloat() else 1f
            val targetH = (fullH * scale).toInt().coerceAtLeast(1)
            probe("SIZE ${targetW}x${targetH}")

            // 用 RGBA_8888 而非 JPEG：规避部分机型 ImageReader JPEG plane buffer 读取时的 native 崩溃
            reader = ImageReader.newInstance(targetW, targetH, PixelFormat.RGBA_8888, 2)
            val surface = reader.surface
            @Suppress("DEPRECATION")
            vd = projection!!.createVirtualDisplay(
                "TongxingCapture", targetW, targetH, density,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                surface, null, mainHandler
            )
            probe("VD_OK")

            reader.setOnImageAvailableListener({ r ->
                if (settled.get()) return@setOnImageAvailableListener
                var image: android.media.Image? = null
                try {
                    image = r.acquireLatestImage()
                    if (image == null) {
                        rejectOnce("NO_FRAME", "未捕获到屏幕画面")
                        return@setOnImageAvailableListener
                    }
                    probe("FRAME_OK")
                    val plane = image.planes[0]
                    val buf = plane.buffer
                    val pixelStride = plane.pixelStride
                    val rowStride = plane.rowStride
                    val rowPadding = rowStride - pixelStride * targetW
                    val bmpW = targetW + rowPadding / pixelStride
                    val bitmap = Bitmap.createBitmap(bmpW, targetH, Bitmap.Config.ARGB_8888)
                    bitmap.copyPixelsFromBuffer(buf)
                    val finalBitmap = if (rowPadding > 0)
                        Bitmap.createBitmap(bitmap, 0, 0, targetW, targetH) else bitmap
                    val baos = ByteArrayOutputStream()
                    finalBitmap.compress(Bitmap.CompressFormat.JPEG, quality.toInt().coerceIn(1, 100), baos)
                    probe("JPEG_OK bytes=${baos.size()}")
                    resolveOnce(Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP))
                } catch (e: Throwable) {
                    rejectOnce("CAPTURE_ERR", e.message ?: "截屏失败")
                } finally {
                    try { image?.close() } catch (_: Exception) {}
                }
            }, mainHandler)

            // 2 秒超时兜底（RGBA 压缩比 JPEG 略慢）
            mainHandler.postDelayed({
                rejectOnce("TIMEOUT", "截屏超时，请重试")
            }, 2000)
        } catch (e: Throwable) {
            probe("CAPTURE_FAIL ${e.message}")
            Companion.lastError = "CAPTURE_FAIL: " + (e.message ?: "截屏失败")
            rejectOnce("ERROR", Companion.lastError)
        }
    }

    /** 启动 mediaProjection 前台服务并等待其进入前台（Android 14+ getMediaProjection 前置条件） */
    private fun startCaptureForegroundService(): Boolean {
        return try {
            if (ScreenCaptureService.isRunning) return true
            ScreenCaptureService.startError = ""
            val intent = Intent(reactContext, ScreenCaptureService::class.java)
            ContextCompat.startForegroundService(reactContext, intent)
            val deadline = System.currentTimeMillis() + 2500
            while (!ScreenCaptureService.isRunning && System.currentTimeMillis() < deadline) {
                if (ScreenCaptureService.startError.isNotEmpty()) {
                    Companion.lastError = ScreenCaptureService.startError
                    return false
                }
                Thread.sleep(20)
            }
            if (ScreenCaptureService.isRunning) {
                // v60：截屏前台服务就绪后拉起 Doze 心跳，锁屏静止时穿透唤醒轮询
                DozeHeartbeatService.start(reactContext.applicationContext)
                return true
            }
            Companion.lastError = ScreenCaptureService.startError.ifEmpty {
                "FGS_TIMEOUT: 截屏服务未能进入前台（可能被系统限制）"
            }
            false
        } catch (e: Throwable) {
            Companion.lastError = "FGS_FAIL: " + (e.message ?: "截屏前台服务启动失败")
            false
        }
    }

    /** 停止截屏前台服务（截屏结束后调用，投影本身仍缓存复用） */
    private fun stopCaptureForegroundService() {
        try {
            reactContext.stopService(Intent(reactContext, ScreenCaptureService::class.java))
        } catch (_: Exception) {}
    }
}
