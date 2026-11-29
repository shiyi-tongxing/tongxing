package com.yourname.couplelocation

import android.content.Context
import android.os.Looper
import android.widget.Toast
import java.io.File
import java.io.FileWriter
import java.io.PrintWriter
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.system.exitProcess

/**
 * 全局崩溃捕获：把未捕获异常堆栈写到 App 私有目录 crash.log，
 * 便于远程定位闪退原因（截屏等 native 相关流程的 Java 层异常都能记录）。
 * 记录后仍按系统默认行为退出，不影响原有稳定性。
 */
class CrashHandler(private val context: Context) : Thread.UncaughtExceptionHandler {
    private val defaultHandler = Thread.getDefaultUncaughtExceptionHandler()
    private val logFile: File by lazy { File(context.filesDir, "crash.log") }

    override fun uncaughtException(t: Thread, e: Throwable) {
        try {
            val sdf = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.getDefault())
            FileWriter(logFile, false).use { fw ->
                PrintWriter(fw).use { pw ->
                    pw.println("===== CRASH ${sdf.format(Date())} =====")
                    pw.println("Thread: ${t.name}")
                    pw.println("Message: ${e.message}")
                    e.printStackTrace(pw)
                    pw.println()
                }
            }
        } catch (_: Exception) {}

        // 在主线程给个提示（尽力而为，崩溃时不一定弹得出）
        try {
            Thread {
                Looper.prepare()
                Toast.makeText(context, "同行遇到异常，日志已保存", Toast.LENGTH_SHORT).show()
                Looper.loop()
            }.start()
        } catch (_: Exception) {}

        // 交给系统默认处理器；若没有则自行退出
        if (defaultHandler != null) {
            defaultHandler.uncaughtException(t, e)
        } else {
            android.os.Process.killProcess(android.os.Process.myPid())
            exitProcess(1)
        }
    }

    companion object {
        fun install(context: Context) {
            Thread.setDefaultUncaughtExceptionHandler(CrashHandler(context.applicationContext))
        }
    }
}
