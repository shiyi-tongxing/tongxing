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
import java.io.File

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
        // 只缓存「授权凭证」(resultCode/resultData)，不缓存投影对象。
        // MediaProjection 是一次性资源：必须在每次截屏结束时 stop()，否则系统会泄漏投影槽位，
        // 第二次截屏复用失效投影调用 createVirtualDisplay 会在 native 层 SIGSEGV（闪退，try/catch 抓不住）。
        @Volatile private var resultCode: Int = 0
        @Volatile private var resultData: Intent? = null
        // 最近一次授权/截屏失败的真实原因，JS 读取后精确展示（避免错误被吞成笼统的 false）
        @Volatile private var lastError: String = ""
        // 全局并发闸门：同一时刻只允许一次截屏，杜绝新旧截屏资源交叉释放
        private val captureLock = Any()
        @Volatile private var captureBusy = false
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
        promise.resolve(resultData != null)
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
            if (resultData != null) {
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

    /** 读取崩溃日志（若发生过闪退），供诊断；无日志返回空串 */
    @ReactMethod
    fun getCrashLog(promise: Promise) {
        try {
            val f = File(reactContext.filesDir, "crash.log")
            if (f.exists()) promise.resolve(f.readText().take(4000))
            else promise.resolve("")
        } catch (e: Exception) {
            promise.resolve("")
        }
    }

    /** 清除崩溃日志 */
    @ReactMethod
    fun clearCrashLog() {
        try { File(reactContext.filesDir, "crash.log").delete() } catch (_: Exception) {}
    }

    /** 主动释放投影授权（设置里「重新授权」时用） */
    @ReactMethod
    fun release() {
        Companion.resultData = null
        Companion.resultCode = 0
        Companion.lastError = ""
    }

    /**
     * 截取当前屏幕，返回 JPEG 的 base64 字符串。
     * 若尚未授权会 reject NO_PERMISSION，JS 应先调用 requestPermission。
     */
    @ReactMethod
    fun capture(maxWidth: Double, quality: Double, promise: Promise) {
        // 全局闸门：绝不允许两次截屏同时进行——否则旧截屏的异步释放会停掉服务/释放投影，
        // 把正在进行的第二次截屏搞崩（native SIGSEGV）。并发时直接拒绝，让调用方重试。
        synchronized(captureLock) {
            if (captureBusy) {
                Companion.lastError = "BUSY: 上一次截屏尚未结束，请稍后重试"
                promise.reject("BUSY", Companion.lastError)
                return
            }
            captureBusy = true
        }
        try {
            // 主体在 React Native native 线程执行（startCaptureForegroundService 内有 Thread.sleep 轮询，
            // 不能放在主线程，否则会阻塞主线程导致服务 onCreate 无法执行）。
            // ImageReader 回调与资源释放通过 mainHandler 串行到主线程，杜绝多线程 close/release 竞争。
            doCapture(maxWidth, promise)
        } catch (e: Throwable) {
            captureBusy = false
            Companion.lastError = "SCHEDULE_FAIL: " + (e.message ?: "截屏调度失败")
            promise.reject("ERROR", Companion.lastError)
        }
    }

    /** 在主线程执行真正的截屏，所有 native 资源在方法内闭环创建与释放 */
    private fun doCapture(maxWidth: Double, promise: Promise) {
        var projection: MediaProjection? = null
        var reader: ImageReader? = null
        var vd: VirtualDisplay? = null
        val settled = java.util.concurrent.atomic.AtomicBoolean(false)
        val released = java.util.concurrent.atomic.AtomicBoolean(false)
        val mainHandler = Handler(Looper.getMainLooper())

        // 所有 native 资源释放统一 post 到主线程执行，保证与 ImageReader 回调串行，
        // 杜绝「回调正在读 image 时另一线程 close reader」导致的 native SIGSEGV。
        fun scheduleRelease() {
            mainHandler.post {
                if (!released.compareAndSet(false, true)) return@post
                // 顺序关键：先摘 listener → 释放虚拟屏 → 关 reader → 最后 stop 投影。
                // 投影必须在 reader/vd 释放后 stop，否则回调里读 image 会崩。
                try { reader?.setOnImageAvailableListener(null, null) } catch (_: Exception) {}
                try { vd?.release() } catch (_: Exception) {}
                try { reader?.close() } catch (_: Exception) {}
                try { projection?.stop() } catch (_: Exception) {}
                stopCaptureForegroundService()
                captureBusy = false
            }
        }
        fun resolveOnce(b64: String) {
            if (settled.compareAndSet(false, true)) {
                Companion.lastError = ""
                promise.resolve(b64)
                scheduleRelease()
            }
        }
        fun rejectOnce(code: String, msg: String) {
            if (settled.compareAndSet(false, true)) {
                Companion.lastError = "$code: $msg"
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
            val data = Companion.resultData
            if (data == null) {
                rejectOnce("NO_PERMISSION", "尚未获得系统截屏授权，请点「去授权」")
                return
            }
            // 每次截屏都新建投影对象，用完在 scheduleRelease 里 stop —— 绝不跨截屏复用。
            val mpm = reactContext.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            projection = mpm.getMediaProjection(Companion.resultCode, data)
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

            reader = ImageReader.newInstance(targetW, targetH, ImageFormat.JPEG, 2)
            val surface = reader.surface
            @Suppress("DEPRECATION")
            vd = projection!!.createVirtualDisplay(
                "TongxingCapture", targetW, targetH, density,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                surface, null, mainHandler
            )

            reader.setOnImageAvailableListener({ r ->
                if (settled.get()) return@setOnImageAvailableListener
                var image: android.media.Image? = null
                try {
                    image = r.acquireLatestImage()
                    if (image == null) {
                        rejectOnce("NO_FRAME", "未捕获到屏幕画面")
                        return@setOnImageAvailableListener
                    }
                    val buf = image.planes[0].buffer
                    val bytes = ByteArray(buf.remaining())
                    buf.get(bytes)
                    resolveOnce(Base64.encodeToString(bytes, Base64.NO_WRAP))
                } catch (e: Exception) {
                    rejectOnce("CAPTURE_ERR", e.message ?: "截屏失败")
                } finally {
                    try { image?.close() } catch (_: Exception) {}
                }
            }, mainHandler)

            // 1.5 秒超时兜底，只触发一次
            mainHandler.postDelayed({
                rejectOnce("TIMEOUT", "截屏超时，请重试")
            }, 1500)
        } catch (e: Throwable) {
            // 用 Throwable 兜底：包括 SecurityException(投影失效) 等 Error 都能转成回执，
            // 不再让异常冒到 native 层触发崩溃。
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
            // 等待服务 startForeground 完成，最多 2.5 秒（每 20ms 轮询一次）
            val deadline = System.currentTimeMillis() + 2500
            while (!ScreenCaptureService.isRunning && System.currentTimeMillis() < deadline) {
                // 服务明确报告启动失败 → 立即返回真实原因，不再空等
                if (ScreenCaptureService.startError.isNotEmpty()) {
                    Companion.lastError = ScreenCaptureService.startError
                    return false
                }
                Thread.sleep(20)
            }
            if (ScreenCaptureService.isRunning) return true
            Companion.lastError = ScreenCaptureService.startError.ifEmpty {
                "FGS_TIMEOUT: 截屏服务未能进入前台（可能被系统限制）"
            }
            false
        } catch (e: Throwable) {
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
