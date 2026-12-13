package com.moneyflow.app

import android.accessibilityservice.AccessibilityService
import android.os.Handler
import android.os.Looper
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.Toast

/**
 * 支付成功页实时识屏服务（对标钱迹 / 一木记账核心方案）。
 * 仅在支付宝 / 微信 / 云闪付 / 美团的「支付成功 / 付款成功」页面生效，
 * 自动读取屏幕上的金额、商户与付款方式并静默入账，彻底解决扫码付款不弹通知栏的痛点。
 */
class PaymentAccessibilityService : AccessibilityService() {

    private val mainHandler = Handler(Looper.getMainLooper())
    private var lastFp: String = ""
    private var lastCaptureMs: Long = 0L

    companion object {
        private const val COOLDOWN_MS = 30_000L

        private val SUCCESS_ANCHORS = listOf("支付成功", "付款成功", "收款成功", "转账成功", "交易成功")
        private val PENDING_BLOCKERS = listOf("确认付款", "立即付款", "立即支付", "请输入支付密码", "指纹支付", "面容支付", "去支付")

        private val IGNORE_LABELS = setOf(
            "完成", "支付成功", "付款成功", "收款成功", "转账成功", "交易成功",
            "账单详情", "查看详情", "付款方式", "支付方式", "优惠", "立减",
            "商家服务", "服务通知", "全部账单", "返回商家", "关闭", "知道了",
            "去看看", "领积分", "摇一摇", "开发票", "联系商户",
        )

        private val CHANNEL_HINTS = listOf(
            "花呗", "余额宝", "零钱通", "微信零钱", "零钱",
            "招商银行", "工商银行", "建设银行", "农业银行", "中国银行",
            "交通银行", "浦发银行", "中信银行", "平安银行", "民生银行",
            "光大银行", "兴业银行", "广发银行", "邮储银行", "信用卡", "储蓄卡",
        )

        private val CURRENCY_STRICT = Regex("""^[¥￥]\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)$""")
        private val DECIMAL_AMOUNT = Regex("""^(\d{1,3}(?:,\d{3})*\.\d{2}|\d+\.\d{2})$""")
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        val pkg = event.packageName?.toString() ?: return
        val root = rootInActiveWindow ?: return

        val texts = ArrayList<String>(64)
        try {
            collectTexts(root, texts, 150)
        } finally {
            @Suppress("DEPRECATION")
            root.recycle()
        }

        if (texts.isEmpty()) return

        // 必须是已完成的支付结果页，排除“确认付款/输密码”待支付弹窗
        val hasSuccess = texts.any { t -> SUCCESS_ANCHORS.any { t.contains(it) } }
        if (!hasSuccess) return
        val isPendingDialog = texts.any { t -> PENDING_BLOCKERS.any { t.contains(it) } }
        if (isPendingDialog) return

        val amount = extractAmount(texts) ?: return
        val merchant = extractMerchant(texts, pkg)
        val channel = extractChannel(texts, pkg)
        val isIncome = texts.any { it.contains("收款成功") || it.contains("已收款") }

        val now = System.currentTimeMillis()
        val fp = "$pkg|$amount|$merchant|$isIncome"
        if (fp == lastFp && (now - lastCaptureMs) < COOLDOWN_MS) return

        lastFp = fp
        lastCaptureMs = now

        val verb = if (isIncome) "收款" else "付款"
        val syntheticText = buildString {
            append(channel)
            append("：")
            if (merchant.isNotBlank()) {
                append(if (isIncome) "来自" else "向")
                append(merchant)
            }
            append(verb)
            append(amount)
            append("元")
        }

        val added = PaymentQueue.enqueue(
            context = this,
            pkg = pkg,
            title = if (isIncome) "${channel}收款" else "${channel}支付成功",
            text = syntheticText,
            timestamp = now,
        )

        if (added) {
            val label = if (merchant.isNotBlank()) "$merchant ¥$amount" else "¥$amount"
            mainHandler.post {
                Toast.makeText(applicationContext, "Money Flow 已自动记账：$label", Toast.LENGTH_SHORT).show()
            }
        }
    }

    override fun onInterrupt() {
        // no-op
    }

    private fun collectTexts(node: AccessibilityNodeInfo?, out: MutableList<String>, limit: Int) {
        if (node == null || out.size >= limit) return
        val text = node.text?.toString()?.trim()
        if (!text.isNullOrEmpty() && text.length <= 60) {
            out.add(text)
        }
        val childCount = node.childCount
        for (i in 0 until childCount) {
            if (out.size >= limit) break
            val child = node.getChild(i) ?: continue
            try {
                collectTexts(child, out, limit)
            } finally {
                @Suppress("DEPRECATION")
                child.recycle()
            }
        }
    }

    private fun extractAmount(texts: List<String>): String? {
        // 1. 优先找带 ¥ / ￥ 的独立金额节点（过滤优惠/立减）
        for (i in texts.indices) {
            val t = texts[i]
            val prev = if (i > 0) texts[i - 1] else ""
            if (prev.contains("优惠") || prev.contains("立减") || prev.contains("红包") || prev.contains("余额")) {
                continue
            }
            val m = CURRENCY_STRICT.matchEntire(t)
            if (m != null) {
                val clean = m.groupValues[1].replace(",", "")
                if ((clean.toDoubleOrNull() ?: 0.0) > 0.0) return clean
            }
        }
        // 2. 兼容部分版本人民币符号和数字拆成两个节点（如 "￥" + "38.50"）
        for (i in texts.indices) {
            val t = texts[i]
            val prev = if (i > 0) texts[i - 1] else ""
            if (prev.contains("优惠") || prev.contains("立减") || prev.contains("余额")) continue
            val m = DECIMAL_AMOUNT.matchEntire(t)
            if (m != null) {
                val clean = m.groupValues[1].replace(",", "")
                if ((clean.toDoubleOrNull() ?: 0.0) > 0.0) return clean
            }
        }
        return null
    }

    private fun extractMerchant(texts: List<String>, pkg: String): String {
        // 1. 显式标签「收款方 / 商户」后一项
        for (i in 0 until texts.size - 1) {
            val t = texts[i]
            if (t == "收款方" || t == "商户" || t == "商品" || t.startsWith("收款方")) {
                val next = texts[i + 1]
                if (isCandidateMerchant(next)) return next
            }
        }
        // 2. 锚点「支付成功 / 付款成功」附近的非按钮非金额文本（微信和支付宝均把商户名放在此处）
        val anchorIdx = texts.indexOfFirst { t -> SUCCESS_ANCHORS.any { t.contains(it) } }
        if (anchorIdx >= 0) {
            val window = ((anchorIdx + 1) until minOf(texts.size, anchorIdx + 6)).toList() +
                (maxOf(0, anchorIdx - 2) until anchorIdx).toList()
            for (idx in window) {
                val candidate = texts[idx]
                if (isCandidateMerchant(candidate)) return candidate
            }
        }
        return if (pkg == "com.tencent.mm") "微信消费" else "支付宝消费"
    }

    private fun isCandidateMerchant(text: String): Boolean {
        if (text.length < 2 || text.length > 26) return false
        if (text in IGNORE_LABELS) return false
        if (CURRENCY_STRICT.matches(text) || DECIMAL_AMOUNT.matches(text)) return false
        if (text == "¥" || text == "￥") return false
        if (text.contains("优惠") || text.contains("立减") || text.contains("积分") || text.contains("奖励")) return false
        if (CHANNEL_HINTS.any { text == it }) return false
        return true
    }

    private fun extractChannel(texts: List<String>, pkg: String): String {
        for (t in texts) {
            for (hint in CHANNEL_HINTS) {
                if (t.contains(hint)) {
                    return if (hint == "零钱" && pkg == "com.tencent.mm") "微信零钱" else hint
                }
            }
        }
        return when (pkg) {
            "com.tencent.mm" -> "微信零钱"
            "com.eg.android.AlipayGphone" -> "支付宝"
            "com.unionpay" -> "云闪付"
            else -> "支付"
        }
    }
}
