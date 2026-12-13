package com.moneyflow.app

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * 线程安全的本地支付通知持久化队列。
 * - 即使 Money Flow 未打开或手机锁屏，后台捕获的每笔支付也会安全落盘；
 * - 内置「同源 15 秒去重」+「跨通道同金额 45 秒去重」（如无障碍识屏 + 微信通知 + 银行短信同时触发同一笔付款，只记 1 笔、只弹 1 条回执）。
 */
object PaymentQueue {
    private const val PREFS_NAME = "money_flow_capture_queue"
    private const val KEY_QUEUE = "pending_items"
    private const val KEY_LAST_FP = "last_fp"
    private const val KEY_LAST_TS = "last_ts"
    private const val KEY_LAST_AMT = "last_amt"
    private const val KEY_LAST_AMT_TS = "last_amt_ts"
    private const val DEDUP_WINDOW_MS = 15_000L
    private const val CROSS_CHANNEL_DEDUP_MS = 45_000L
    private const val MAX_ITEMS = 100

    @Volatile
    var onCapturedListener: (() -> Unit)? = null

    private fun normalizeAmountKey(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        val v = raw.replace(",", "").trim().toDoubleOrNull() ?: return null
        if (v <= 0.0) return null
        return "%.2f".format(v)
    }

    @Synchronized
    fun enqueue(
        context: Context,
        pkg: String,
        title: String,
        text: String,
        timestamp: Long,
        amountHint: String? = null,
    ): Boolean {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val fp = "$pkg|${title.trim()}|${text.trim()}"
        val lastFp = prefs.getString(KEY_LAST_FP, null)
        val lastTs = prefs.getLong(KEY_LAST_TS, 0L)
        if (fp == lastFp && (timestamp - lastTs) in 0..DEDUP_WINDOW_MS) {
            return false
        }

        // 跨通道金额去重：45 秒内不同来源（识屏 / 通知栏 / 银行短信）捕获到相同金额自动合并
        val amtKey = normalizeAmountKey(amountHint)
        if (amtKey != null) {
            val prevAmt = prefs.getString(KEY_LAST_AMT, null)
            val prevAmtTs = prefs.getLong(KEY_LAST_AMT_TS, 0L)
            if (amtKey == prevAmt && (timestamp - prevAmtTs) in 0..CROSS_CHANNEL_DEDUP_MS) {
                return false
            }
        }

        val arr = readArray(prefs.getString(KEY_QUEUE, null))
        val item = JSONObject().apply {
            put("id", UUID.randomUUID().toString())
            put("pkg", pkg)
            put("title", title)
            put("text", text)
            put("timestamp", timestamp)
        }
        arr.put(item)

        val trimmed = JSONArray()
        val start = if (arr.length() > MAX_ITEMS) arr.length() - MAX_ITEMS else 0
        for (i in start until arr.length()) {
            trimmed.put(arr.get(i))
        }

        val editor = prefs.edit()
            .putString(KEY_QUEUE, trimmed.toString())
            .putString(KEY_LAST_FP, fp)
            .putLong(KEY_LAST_TS, timestamp)
        if (amtKey != null) {
            editor.putString(KEY_LAST_AMT, amtKey)
            editor.putLong(KEY_LAST_AMT_TS, timestamp)
        }
        editor.apply()

        onCapturedListener?.invoke()
        return true
    }

    @Synchronized
    fun drain(context: Context): String {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_QUEUE, "[]") ?: "[]"
        if (raw != "[]") {
            prefs.edit().putString(KEY_QUEUE, "[]").apply()
        }
        return raw
    }

    @Synchronized
    fun count(context: Context): Int {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return readArray(prefs.getString(KEY_QUEUE, null)).length()
    }

    private fun readArray(raw: String?): JSONArray {
        if (raw.isNullOrBlank()) return JSONArray()
        return try {
            JSONArray(raw)
        } catch (_: Exception) {
            JSONArray()
        }
    }
}
