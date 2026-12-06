package com.yourname.couplelocation

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.BufferedInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.zip.GZIPInputStream

/**
 * 应用内一键更新：下载直链 APK 到应用私有目录，再拉起系统安装器。
 * 不依赖第三方下载库，避免引入额外依赖导致启动崩溃。
 * JS 侧事件：onDownloadProgress({progress, downloaded, total})
 */
class ApkUpdaterModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {

    override fun getName(): String = "ApkUpdater"

    private val executor = Executors.newSingleThreadExecutor()

    /** 下载 APK 到缓存目录，成功后 resolve 本地文件路径；失败 reject。 */
    @ReactMethod
    fun downloadApk(urlString: String, fileName: String, promise: Promise) {
        executor.execute {
            var conn: HttpURLConnection? = null
            try {
                val url = URL(urlString)
                conn = url.openConnection() as HttpURLConnection
                conn.connectTimeout = 20000
                conn.readTimeout = 30000
                conn.instanceFollowRedirects = true
                conn.requestMethod = "GET"
                conn.connect()

                val code = conn.responseCode
                if (code !in 200..299) {
                    promise.reject("HTTP_$code", "下载失败：HTTP $code")
                    return@execute
                }

                val total = conn.contentLengthLong
                val dir = File(ctx.cacheDir, "updates").apply { if (!exists()) mkdirs() }
                // 每次下载覆盖同名文件，避免残留旧包
                val safeName = fileName.ifBlank { "update.apk" }.replace(Regex("[^A-Za-z0-9._-]"), "_")
                val outFile = File(dir, safeName)
                if (outFile.exists()) outFile.delete()

                var downloaded = 0L
                BufferedInputStream(conn.inputStream).use { input ->
                    FileOutputStream(outFile).use { output ->
                        val buf = ByteArray(16 * 1024)
                        var len: Int
                        while (input.read(buf).also { len = it } != -1) {
                            output.write(buf, 0, len)
                            downloaded += len
                            if (total > 0 && downloaded % (256 * 1024) < len) {
                                emitProgress(downloaded, total)
                            }
                        }
                        output.flush()
                    }
                }
                emitProgress(downloaded, if (total > 0) total else downloaded)

                if (outFile.length() < 1024 * 1024) {
                    promise.reject("FILE_TOO_SMALL", "下载文件过小，可能不是有效的安装包")
                    outFile.delete()
                    return@execute
                }
                promise.resolve(outFile.absolutePath)
            } catch (e: Exception) {
                promise.reject("DOWNLOAD_FAILED", e.message ?: "下载失败", e)
            } finally {
                conn?.disconnect()
            }
        }
    }

    /** 拉起系统安装器。Android 8+ 需要 REQUEST_INSTALL_PACKAGES 权限。 */
    @ReactMethod
    fun installApk(filePath: String, promise: Promise) {
        try {
            val file = File(filePath)
            if (!file.exists()) {
                promise.reject("FILE_NOT_FOUND", "安装包不存在")
                return
            }
            val uri: Uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                FileProvider.getUriForFile(ctx, "${ctx.packageName}.fileprovider", file)
            } else {
                Uri.fromFile(file)
            }
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            ctx.startActivity(intent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("INSTALL_FAILED", e.message ?: "无法打开安装器", e)
        }
    }

    /** 下载并直接安装（一步到位），成功后 resolve true。 */
    @ReactMethod
    fun downloadAndInstall(urlString: String, fileName: String, promise: Promise) {
        executor.execute {
            var conn: HttpURLConnection? = null
            try {
                val conn0 = URL(urlString).openConnection() as HttpURLConnection
                conn = conn0
                conn0.connectTimeout = 20000
                conn0.readTimeout = 30000
                conn0.instanceFollowRedirects = true
                conn0.requestMethod = "GET"
                conn0.connect()

                val code = conn0.responseCode
                if (code !in 200..299) {
                    promise.reject("HTTP_$code", "下载失败：HTTP $code")
                    return@execute
                }
                val total = conn0.contentLengthLong
                val dir = File(ctx.cacheDir, "updates").apply { if (!exists()) mkdirs() }
                val safeName = fileName.ifBlank { "update.apk" }.replace(Regex("[^A-Za-z0-9._-]"), "_")
                val outFile = File(dir, safeName)
                if (outFile.exists()) outFile.delete()

                var downloaded = 0L
                BufferedInputStream(conn0.inputStream).use { input ->
                    FileOutputStream(outFile).use { output ->
                        val buf = ByteArray(16 * 1024)
                        var len: Int
                        while (input.read(buf).also { len = it } != -1) {
                            output.write(buf, 0, len)
                            downloaded += len
                            if (total > 0 && downloaded % (256 * 1024) < len) emitProgress(downloaded, total)
                        }
                        output.flush()
                    }
                }
                emitProgress(downloaded, if (total > 0) total else downloaded)

                if (outFile.length() < 1024 * 1024) {
                    promise.reject("FILE_TOO_SMALL", "下载文件过小")
                    outFile.delete()
                    return@execute
                }

                // v99：高速源下载的是 gzip 压缩的 APK（约 30MB，绕过 50MB 上传限制），
                // 下载完成后解压成真正的 APK 再交给系统安装器。
                var installFile = outFile
                if (safeName.endsWith(".gz")) {
                    val apkName = safeName.removeSuffix(".gz")
                    val apkFile = File(dir, apkName)
                    if (apkFile.exists()) apkFile.delete()
                    try {
                        GZIPInputStream(FileInputStream(outFile)).use { gis ->
                            FileOutputStream(apkFile).use { fos ->
                                val buf = ByteArray(64 * 1024)
                                var len: Int
                                while (gis.read(buf).also { len = it } != -1) {
                                    fos.write(buf, 0, len)
                                }
                                fos.flush()
                            }
                        }
                    } catch (e: Exception) {
                        promise.reject("DECOMPRESS_FAILED", "解压安装包失败：${e.message}")
                        outFile.delete()
                        return@execute
                    }
                    outFile.delete()
                    installFile = apkFile
                    if (installFile.length() < 1024 * 1024) {
                        promise.reject("FILE_TOO_SMALL", "解压后的安装包过小")
                        installFile.delete()
                        return@execute
                    }
                }

                val uri: Uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    FileProvider.getUriForFile(ctx, "${ctx.packageName}.fileprovider", installFile)
                } else {
                    Uri.fromFile(installFile)
                }
                val intent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                ctx.startActivity(intent)
                promise.resolve(true)
            } catch (e: Exception) {
                promise.reject("UPDATE_FAILED", e.message ?: "更新失败", e)
            } finally {
                conn?.disconnect()
            }
        }
    }

    private fun emitProgress(downloaded: Long, total: Long) {
        try {
            val map: WritableMap = Arguments.createMap().apply {
                putDouble("progress", if (total > 0) downloaded.toDouble() / total else 0.0)
                putDouble("downloaded", downloaded.toDouble())
                putDouble("total", total.toDouble())
            }
            ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                ?.emit("onDownloadProgress", map)
        } catch (_: Exception) {}
    }
}
