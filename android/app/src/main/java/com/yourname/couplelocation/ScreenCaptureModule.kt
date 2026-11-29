package com.yourname.couplelocation

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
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
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.ByteArrayOutputStream

/**
 * 安卓端截屏模块：MediaProjection 截取整个屏幕（含其他 App），压缩成 JPEG base64 回传 JS。
 *
 * 授权策略：首次调用 requestPermission 弹系统授权框；拿到 resultCode+Intent 后在本进程缓存，
 * 之后 capture 直接复用投影对象，不再重复弹窗（对应「授权一次后免确认」）。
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

    /** 是否已经拿到投影授权（进程内） */
    @ReactMethod
    fun hasPermission(promise: Promise) {
        promise.resolve(mediaProjection != null)
    }

    /** 首次请求屏幕捕获授权：弹系统对话框 */
    @ReactMethod
    fun requestPermission(promise: Promise) {
        try {
            val activity = reactContext.currentActivity
            if (activity == null) {
                promise.reject("NO_ACTIVITY", "无法获取界面，请打开 APP 后重试")
                return
            }
            if (mediaProjection != null) {
                promise.resolve(true)
                return
            }
            // 若上一次授权请求还挂着（JS 侧已超时放弃），先把它清掉，避免结果错乱
            pendingPromise?.let {
                try { it.reject("SUPERSEDED", "授权请求已被新的请求取代") } catch (_: Exception) {}
            }
            pendingPromise = promise
            val mpm = reactContext.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            val intent = mpm.createScreenCaptureIntent()
            activity.startActivityForResult(intent, REQ_CODE)
        } catch (e: Exception) {
            promise.reject("ERROR", e.message ?: "请求授权失败")
        }
    }

    override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode != REQ_CODE) return
        val p = pendingPromise ?: return
        pendingPromise = null
        if (resultCode == Activity.RESULT_OK && data != null) {
            Companion.resultCode = resultCode
            Companion.resultData = data
            try {
                val mpm = reactContext.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
                mediaProjection = mpm.getMediaProjection(resultCode, data)
                p.resolve(true)
            } catch (e: Exception) {
                p.reject("ERROR", e.message ?: "创建投影失败")
            }
        } else {
            p.resolve(false)
        }
    }

    override fun onNewIntent(intent: Intent) {}

    /**
     * 截取当前屏幕，返回 JPEG 的 base64 字符串。
     * 若尚未授权会 reject NO_PERMISSION，JS 应先调用 requestPermission。
     */
    @ReactMethod
    fun capture(maxWidth: Double, quality: Double, promise: Promise) {
        val mp = mediaProjection
        if (mp == null) {
            // 尝试用缓存的 resultData 恢复投影（进程未被杀但对象丢失时）
            val data = Companion.resultData
            if (data == null) {
                promise.reject("NO_PERMISSION", "尚未授权截屏")
                return
            }
            try {
                val mpm = reactContext.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
                mediaProjection = mpm.getMediaProjection(Companion.resultCode, data)
            } catch (e: Exception) {
                promise.reject("NO_PERMISSION", "投影授权已失效，请重新授权")
                return
            }
        }
        val projection = mediaProjection ?: run {
            promise.reject("NO_PERMISSION", "投影授权已失效")
            return
        }

        var reader: ImageReader? = null
        var vd: VirtualDisplay? = null
        val settled = java.util.concurrent.atomic.AtomicBoolean(false)
        fun resolveOnce(b64: String) { if (settled.compareAndSet(false, true)) promise.resolve(b64) }
        fun rejectOnce(code: String, msg: String) { if (settled.compareAndSet(false, true)) promise.reject(code, msg) }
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
                // Android 14+：截屏类投影需声明 mediaProjection 前台服务类型；
                // 这里用 FLAG_AUTO_MIRROR，授权已在前台 Activity 完成。
                projection.createVirtualDisplay(
                    "TongxingCapture", targetW, targetH, density,
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                    surface, null, null
                )
            } else {
                @Suppress("DEPRECATION")
                projection.createVirtualDisplay(
                    "TongxingCapture", targetW, targetH, density,
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                    surface, null, null
                )
            }

            reader.setOnImageAvailableListener({ r ->
                try {
                    val image = r.acquireLatestImage()
                    if (image == null) {
                        rejectOnce("NO_FRAME", "未捕获到屏幕画面")
                        return@setOnImageAvailableListener
                    }
                    try {
                        val plane = image.planes[0]
                        val buf = plane.buffer
                        val bytes = ByteArray(buf.remaining())
                        buf.get(bytes)
                        // JPEG 已编码，直接 base64；quality 参数对 JPEG ImageReader 不生效，
                        // 通过缩放尺寸控制体积。
                        val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
                        resolveOnce(b64)
                    } finally {
                        image.close()
                    }
                } catch (e: Exception) {
                    rejectOnce("CAPTURE_ERR", e.message ?: "截屏失败")
                } finally {
                    releaseQuietly(vd, reader)
                }
            }, null)

            // 超时兜底：1.5 秒内没拿到帧就报错，避免永久挂起
            Handler(Looper.getMainLooper()).postDelayed({
                rejectOnce("TIMEOUT", "截屏超时，请重试")
                releaseQuietly(vd, reader)
            }, 1500)

        } catch (e: Exception) {
            releaseQuietly(vd, reader)
            rejectOnce("ERROR", e.message ?: "截屏失败")
        }
    }

    /** 主动释放投影授权（设置里「重新授权」时用） */
    @ReactMethod
    fun release() {
        try { mediaProjection?.stop() } catch (_: Exception) {}
        mediaProjection = null
        resultData = null
        resultCode = 0
    }

    private fun releaseQuietly(vd: VirtualDisplay?, reader: ImageReader?) {
        try { vd?.release() } catch (_: Exception) {}
        try { reader?.close() } catch (_: Exception) {}
    }
}
