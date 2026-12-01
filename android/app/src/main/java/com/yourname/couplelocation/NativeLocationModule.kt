package com.yourname.couplelocation

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule

/**
 * 不依赖 Google Play Services 的原生定位模块。
 *
 * 背景：expo-location 在 Android 上通过 GMS 的 FusedLocationProviderClient 定位，
 * 国行荣耀/华为等机型没有 GMS，会报 "LocationServices.API is not available on this device
 * (SERVICE_INVALID)"，导致永远取不到坐标。本模块直接用系统 LocationManager（GPS/网络），
 * 完全绕开 GMS，专供这类机型使用。
 */
class NativeLocationModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {

    override fun getName(): String = "NativeLocation"

    private val mainHandler = Handler(Looper.getMainLooper())

    init {
        // 把 ReactContext 注入前台服务，供其把后台定位坐标回传 JS
        LocationForegroundService.reactContext = ctx
    }

    /** 启动真·后台持续定位前台服务（绕开 GMS，常驻通知保活） */
    @ReactMethod
    fun startForegroundService(minTimeMs: Double, minDistanceM: Double) {
        try {
            val i = Intent(ctx, LocationForegroundService::class.java)
            i.putExtra(LocationForegroundService.EXTRA_MIN_TIME, minTimeMs.toLong().coerceIn(1000, 300000))
            i.putExtra(LocationForegroundService.EXTRA_MIN_DIST, minDistanceM.toFloat().coerceAtLeast(0f))
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i)
            else ctx.startService(i)
            // v60：定位开启时同步拉起 Doze 穿透心跳，静止/锁屏也能持续上报
            DozeHeartbeatService.start(ctx)
        } catch (e: Exception) {
            android.util.Log.w("NativeLocation", "startForegroundService failed: ${e.message}")
        }
    }

    /** 停止后台前台服务 */
    @ReactMethod
    fun stopForegroundService() {
        try {
            ctx.stopService(Intent(ctx, LocationForegroundService::class.java))
            // v60：定位关闭时一并停止心跳（截屏服务若仍需，可由其自行启动）
            DozeHeartbeatService.stop(ctx)
        } catch (_: Exception) {}
    }

    /** 后台前台服务是否在运行 */
    @ReactMethod
    fun isForegroundServiceRunning(promise: Promise) {
        promise.resolve(LocationForegroundService.isRunning)
    }

    companion object {
        const val EVENT_LOCATION_CHANGED = "NativeLocationChanged"
        @Volatile
        var continuousListener: LocationListener? = null
        @Volatile
        var continuousRunning = false
    }

    private fun hasLocationPermission(): Boolean {
        val fine = ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        return fine || coarse
    }

    private fun locationManager(): LocationManager? =
        ctx.getSystemService(Context.LOCATION_SERVICE) as? LocationManager

    private fun providerEnabled(lm: LocationManager): Boolean =
        lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER) || lm.isProviderEnabled(LocationManager.GPS_PROVIDER)

    private fun toMap(loc: Location): WritableMap {
        val m = Arguments.createMap()
        m.putDouble("latitude", loc.latitude)
        m.putDouble("longitude", loc.longitude)
        m.putDouble("accuracy", loc.accuracy.toDouble())
        val alt = if (loc.hasAltitude()) loc.altitude else 0.0
        m.putDouble("altitude", alt)
        val spd = if (loc.hasSpeed()) loc.speed.toDouble() else 0.0
        m.putDouble("speed", spd)
        m.putDouble("timestamp", loc.time.toDouble())
        m.putString("provider", loc.provider ?: "")
        return m
    }

    /**
     * 取一次当前位置。策略：
     * 1) 先读 getLastKnownLocation（GPS/网络里选最新的），几乎瞬时返回；
     * 2) 同时注册一次性更新监听，拿到更精确的实时 fix 就覆盖返回；
     * 3) 超时（默认 8 秒）后用缓存，两者都没有才 reject。
     * 即便室内 GPS 拿不到，也能立刻给出网络/缓存坐标，不会卡在等 GPS 卫星。
     */
    @ReactMethod
    fun getCurrentPosition(timeoutMs: Double, promise: Promise) {
        if (!hasLocationPermission()) {
            promise.reject("NO_PERMISSION", "定位权限未授予")
            return
        }
        val lm = locationManager()
        if (lm == null || !providerEnabled(lm)) {
            promise.reject("NO_PROVIDER", "定位服务未开启或无可用 provider")
            return
        }
        val timeout = timeoutMs.toLong().coerceIn(1000, 20000)

        var cached: Location? = null
        val providers = mutableListOf<String>()
        for (p in arrayOf(LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER)) {
            if (!lm.isProviderEnabled(p)) continue
            providers.add(p)
            try {
                val last = lm.getLastKnownLocation(p)
                if (last != null && (cached == null || last.time > cached.time)) cached = last
            } catch (_: SecurityException) {}
        }

        var settled = false
        val listener = object : LocationListener {
            override fun onLocationChanged(location: Location) {
                if (settled) return
                if (!location.hasAccuracy() || location.accuracy > 500f) return
                settled = true
                try { lm.removeUpdates(this) } catch (_: Exception) {}
                mainHandler.removeCallbacksAndMessages(null)
                promise.resolve(toMap(location))
            }
            override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
            override fun onProviderEnabled(provider: String) {}
            override fun onProviderDisabled(provider: String) {}
        }

        for (p in providers) {
            try { lm.requestLocationUpdates(p, 1000L, 0f, listener, Looper.getMainLooper()) }
            catch (_: SecurityException) {}
        }

        mainHandler.postDelayed({
            if (settled) return@postDelayed
            settled = true
            try { lm.removeUpdates(listener) } catch (_: Exception) {}
            if (cached != null) promise.resolve(toMap(cached))
            else promise.reject("NO_FIX", "超时未取得定位，且无缓存位置")
        }, timeout)
    }

    /** 开始持续定位：用 LocationManager 持续取位，通过事件回传 JS（前台+后台共用） */
    @ReactMethod
    fun startContinuous(minTimeMs: Double, minDistanceM: Double) {
        if (!hasLocationPermission()) return
        val lm = locationManager() ?: return
        stopContinuousInternal(lm)
        val listener = object : LocationListener {
            override fun onLocationChanged(location: Location) {
                if (!location.hasAccuracy() || location.accuracy > 500f) return
                emitLocation(toMap(location))
            }
            override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
            override fun onProviderEnabled(provider: String) {}
            override fun onProviderDisabled(provider: String) {}
        }
        continuousListener = listener
        val t = minTimeMs.toLong().coerceIn(1000, 300000)
        val d = minDistanceM.toFloat().coerceAtLeast(0f)
        for (p in arrayOf(LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER)) {
            if (!lm.isProviderEnabled(p)) continue
            try { lm.requestLocationUpdates(p, t, d, listener, Looper.getMainLooper()) }
            catch (_: SecurityException) {}
        }
        continuousRunning = true
    }

    @ReactMethod
    fun stopContinuous() {
        val lm = locationManager() ?: return
        stopContinuousInternal(lm)
    }

    private fun stopContinuousInternal(lm: LocationManager) {
        continuousListener?.let {
            try { lm.removeUpdates(it) } catch (_: Exception) {}
        }
        continuousListener = null
        continuousRunning = false
    }

    @ReactMethod
    fun isContinuousRunning(promise: Promise) {
        promise.resolve(continuousRunning)
    }

    private fun emitLocation(map: WritableMap) {
        try {
            ctx.runOnUiQueueThread {
                if (ctx.hasActiveReactInstance()) {
                    ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                        .emit(EVENT_LOCATION_CHANGED, map)
                }
            }
        } catch (_: Exception) {}
    }

    /** 是否有可用的定位 provider（给诊断用） */
    @ReactMethod
    fun getProviderInfo(promise: Promise) {
        try {
            val lm = locationManager()
            if (lm == null) {
                promise.resolve("LocationManager 不可用")
                return
            }
            val parts = mutableListOf<String>()
            parts += "network=${lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)}"
            parts += "gps=${lm.isProviderEnabled(LocationManager.GPS_PROVIDER)}"
            val cached = mutableListOf<Location>()
            for (p in arrayOf(LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER)) {
                if (!lm.isProviderEnabled(p)) continue
                try { lm.getLastKnownLocation(p)?.let { cached += it } }
                catch (_: SecurityException) {}
            }
            parts += "lastKnown=${cached.size}"
            promise.resolve(parts.joinToString(" / "))
        } catch (e: Exception) {
            promise.resolve("读取失败：${e.message}")
        }
    }

    override fun onCatalystInstanceDestroy() {
        locationManager()?.let { stopContinuousInternal(it) }
        super.onCatalystInstanceDestroy()
    }
}
