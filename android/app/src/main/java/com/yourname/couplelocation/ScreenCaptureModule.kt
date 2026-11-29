package com.yourname.couplelocation

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.ImageFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.Looper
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

/**
 * 安卓端截屏模块：MediaProjection 截取整个屏幕（含其他 App），压缩成 JPEG base64 回传 JS。
 *
 * 授权策略：首次调用 requestPermission 弹系统授权框；拿到 resultCode+Intent 后在本进程缓存，
 * 之后 capture 直接复用投影对象，不再重复弹窗（对应「授权一次后免确认」）。
 * 关键修复：授权回调里只保存凭证、不立即 getMediaProjection —— 部分国产 ROM 在回调里创建
 * 投影会抛异常，之前被误判成「未授权」。现在投影延迟到真正截屏时创建，并把真实错误码透传。
 * 注意：Android 系统不允许永久授权——App 进程被杀 / 重启后需重新授权一次。
 */
class ScreenCaptureModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext), ActivityEventListener {

    companion object {
        private const val REQ_CODE = 20240
        private const val TAG = "ScreenCapture"
        // 进程内缓存的投影授权（跨截屏复用，免重复弹窗）
        @Volatile private var mediaProjection: MediaProjection? = null
        @Volatile private var resultCode: Int = 0
        @Volatile private var resultData: Intent? = null
        // 最近一次授权/截屏失败的真实原因，JS 读取后精确展示（避免错误被吞成笼统的 false）
        @Volatile private var lastError: String = ""
    }

    private var pendingPromise: Promise? = null

    init {
        reactContext.addActivityEventListener(this)
    }

    override fun getName(): String = "ScreenCapture"

    /** 本设备是否具备截屏能力：安卓 5.0+ 支持 MediaProjection，恒为 true */
    @ReactMethod
    fun isAvailable(promise: Promise) {
        promise.resolve(Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP)
    }

    /** 是否已经拿到投影授权（进程内）。保存了凭证即视为已授权，投影对象延迟创建。 */
    @ReactMethod
    fun hasPermission(promise: Promise) {
        promise.resolve(mediaProjection != null || resultData != null)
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
            if (mediaProjection != null || resultData != null) {
                Companion.lastError = ""
                promise.resolve(true)
                return
            }
            // 若上一次授权请求还挂着（JS 侧已超时放弃），先把它清掉，避免结果错乱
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
            // 只保存授权凭证，不在这里 getMediaProjection —— 国产 ROM 上回调里创建投影常抛异常，
            // 之前被当成「授权失败」。现在一律视为授权成功，投影延迟到 capture 时创建。
            Companion.resultCode = resultCode
            Companion.resultData = data
            Companion.lastError = ""
            p.resolve(true)
        } else {
            Companion.lastError = if (resultCode == Activity.RESULT_CANCELED)
                "CANCELED: 系统授权框被取消，请在弹窗点「立即开始」"
            else "NO_DATA: 系统未返回授权数据，请重试"
            p.resolve(false)
        }
    }

    override fun onNewIntent(intent: Intent) {}

    /** 读取最近一次授权/截屏失败的真实原因，供 UI 精确提示 */
    @ReactMethod
    fun getLastCaptureError(promise: Promise) {
        promise.resolve(Companion.lastError)
    }

    /** 主动释放投影授权（设置里「重新授权」时用） */
    @ReactMethod
    fun release() {
        try { mediaProjection?.stop() } catch (_: Exception) {}
        mediaProjection = null
        resultData = null
        resultCode = 0
        Companion.lastError = ""
    }

    /**
     * 截取当前屏幕，返回 JPEG 的 base64 字符串。
     * 若尚未授权会 reject NO_PERMISSION，JS 应先调用 requestPermission。
     */
    @ReactMethod
    fun capture(maxWidth: Double, quality: Double, promise: Promise) {
        // Android 14+ 强制要求：getMediaProjection() 之前必须有一个 mediaProjection 类型的
        // 前台服务正在运行，否则抛 SecurityException。先启动并等待前台服务就绪。
        if (!startCaptureForegroundService()) {
            Companion.lastError = Companion.lastError.ifEmpty { "FGS_FAIL: 截屏服务启动失败" }
            promise.reject("NO_PERMISSION", Companion.lastError)
            return
        }
        // 延迟创建投影：授权时只保存了 resultCode/resultData，这里才真正创建
        var projection = mediaProjection
        if (projection == null) {
            val data = Companion.resultData
            if (data == null) {
                Companion.lastError = "NO_PERMISSION: 尚未获得系统截屏授权，请点「去授权」"
                stopCaptureForegroundService()
                promise.reject("NO_PERMISSION", Companion.lastError)
                return
            }
            try {
                val mpm = reactContext.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
                projection = mpm.getMediaProjection(Companion.resultCode, data)
                mediaProjection = projection
                Companion.lastError = ""
            } catch (e: Exception) {
                Companion.lastError = "PROJECTION_FAIL: " + (e.message ?: "投影授权已失效，请点「去授权」重新授权")
                stopCaptureForegroundService()
                promise.reject("NO_PERMISSION", Companion.lastError)
                return
            }
        }
        val mp = projection ?: run {
            Companion.lastError = "NO_PROJECTION: 投影不可用，请点「去授权」"
            promise.reject("NO_PERMISSION", Companion.lastError)
            return
        }

        var reader: ImageReader? = null
        var vd: VirtualDisplay? = null
        val settled = java.util.concurrent.atomic.AtomicBoolean(false)
        // 关键修复：资源（reader/vd/前台服务）只允许释放一次。
        // 之前成功回调 finally 和超时回调会同时释放，二次 close/release 触发 native 崩溃（闪退）。
        val released = java.util.concurrent.atomic.AtomicBoolean(false)
        val mainHandler = Handler(Looper.getMainLooper())
        fun releaseOnce() {
            if (!released.compareAndSet(false, true)) return
            try { reader?.setOnImageAvailableListener(null, null) } catch (_: Exception) {}
            try { vd?.release() } catch (_: Exception) {}
            try { reader?.close() } catch (_: Exception) {}
            stopCaptureForegroundService()
        }
        fun resolveOnce(b64: String) {
            if (settled.compareAndSet(false, true)) {
                Companion.lastError = ""
                promise.resolve(b64)
                // 先回执再异步释放，避免在同一调用栈里 close 正在回调的 reader
                mainHandler.post { releaseOnce() }
            }
        }
        fun rejectOnce(code: String, msg: String) {
            if (settled.compareAndSet(false, true)) {
                Companion.lastError = "$code: $msg"
                promise.reject(code, msg)
                mainHandler.post { releaseOnce() }
            }
        }
        try {
            val wm = reactContext.getSystemService(Context.WINDOW_SERVICE) as WindowManager
            val display: Display = wm.defaultDisplay
            val metrics = DisplayMetrics()
            @Suppress("DEPRECATION")
            display.getRealMetrics(metrics)
            val fullW = metrics.widthPixels
            val fullH = metrics.heightPixels
            val density = metrics.densityDpi

            // 按 maxWidth 等比缩放，控制图片体积
            val targetW = if (maxWidth > 0 && fullW > maxWidth) maxWidth.toInt() else fullW
            val scale = targetW.toFloat() / fullW.toFloat()
            val targetH = (fullH * scale).toInt()

            reader = ImageReader.newInstance(targetW, targetH, ImageFormat.JPEG, 2)
            val surface = reader.surface

            vd = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                mp.createVirtualDisplay(
                    "TongxingCapture", targetW, targetH, density,
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                    surface, null, mainHandler
                )
            } else {
                @Suppress("DEPRECATION")
                mp.createVirtualDisplay(
                    "TongxingCapture", targetW, targetH, density,
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                    surface, null, mainHandler
                )
            }

            // listener 用主线程 handler，回调有序，避免并发 close
            reader.setOnImageAvailableListener({ r ->
                if (settled.get()) return@setOnImageAvailableListener
                var image: android.media.Image? = null
                try {
                    image = r.acquireLatestImage()
                    if (image == null) {
                        rejectOnce("NO_FRAME", "未捕获到屏幕画面")
                        return@setOnImageAvailableListener
                    }
                    val plane = image.planes[0]
                    val buf = plane.buffer
                    val bytes = ByteArray(buf.remaining())
                    buf.get(bytes)
                    val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
                    resolveOnce(b64)
                } catch (e: Exception) {
                    rejectOnce("CAPTURE_ERR", e.message ?: "截屏失败")
                } finally {
                    try { image?.close() } catch (_: Exception) {}
                }
            }, mainHandler)

            // 超时兜底：1.5 秒内没拿到帧就报错，避免永久挂起（只触发一次）
            mainHandler.postDelayed({
                rejectOnce("TIMEOUT", "截屏超时，请重试")
            }, 1500)

        } catch (e: Exception) {
            Companion.lastError = "VIRTUAL_DISPLAY_FAIL: " + (e.message ?: "创建截屏画面失败")
            rejectOnce("ERROR", Companion.lastError)
        }
    }

    /** 启动 mediaProjection 前台服务并等待其进入前台（Android 14+ getMediaProjection 前置条件） */
    private fun startCaptureForegroundService(): Boolean {
        return try {
            if (ScreenCaptureService.isRunning) return true
            val intent = Intent(reactContext, ScreenCaptureService::class.java)
            ContextCompat.startForegroundService(reactContext, intent)
            // 等待服务 startForeground 完成，最多 2 秒（每 20ms 轮询一次）
            val deadline = System.currentTimeMillis() + 2000
            while (!ScreenCaptureService.isRunning && System.currentTimeMillis() < deadline) {
                Thread.sleep(20)
            }
            ScreenCaptureService.isRunning
        } catch (e: Exception) {
            Companion.lastError = "FGS_FAIL: " + (e.message ?: "截屏前台服务启动失败")
            false
        }
    }

    /** 停止截屏前台服务（截屏结束后调用，避免通知常驻） */
    private fun stopCaptureForegroundService() {
        try {
            reactContext.stopService(Intent(reactContext, ScreenCaptureService::class.java))
        } catch (_: Exception) {}
    }

}
