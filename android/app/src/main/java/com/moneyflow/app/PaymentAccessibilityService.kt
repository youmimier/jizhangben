package com.moneyflow.app

import android.accessibilityservice.AccessibilityService
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import android.widget.Toast

/**
 * 全软件通用支付成功页实时识屏引擎（无 App 白名单限制）。
 * 覆盖手机上安装的任何软件：微信、支付宝、云闪付、拼多多、抖音、美团、饿了么、京东、淘宝、
 * 滴滴、高德、小红书、携程、12306、各银行 App、小米钱包、数字人民币等任意付款成功页面。
 */
class PaymentAccessibilityService : AccessibilityService() {

    private val mainHandler = Handler(Looper.getMainLooper())
    private var lastFp: String = ""
    private var lastCaptureMs: Long = 0L

    companion object {
        private const val COOLDOWN_MS = 30_000L

        /** 强完成态锚点：出现即代表付款/扣款/收款已完成 */
        private val STRONG_SUCCESS_ANCHORS = listOf(
            "支付成功", "付款成功", "收款成功", "转账成功", "交易成功",
            "支付完成", "支付已完成", "扣款成功", "缴费成功", "充值成功",
            "买单成功", "购买成功", "出票成功", "还款成功", "已支付成功",
        )

        /** 弱完成态锚点：需同时配合实付/支付方式词，避免普通订单详情页误判 */
        private val SOFT_SUCCESS_ANCHORS = listOf("下单成功", "已支付", "已付款", "支付已成功")
        private val SOFT_CONFIRM_HINTS = listOf("实付", "支付方式", "付款方式", "付款金额", "实付款", "收款方", "账单详情", "交易单号", "订单号")

        /** 正在输入密码/尚未点确认的阻断词（严格排除未完成的收银台） */
        private val ACTIVE_CHECKOUT_BLOCKERS = listOf(
            "请输入支付密码", "输入支付密码", "确认付款", "验证指纹", "指纹支付", "面容支付", "刷脸支付", "免密支付开通",
        )

        private val IGNORED_PACKAGES = setOf(
            "com.android.systemui",
            "com.android.settings",
            "com.miui.home",
            "com.miui.securitycenter",
            "com.google.android.inputmethod.latin",
            "com.sohu.inputmethod.sogou",
            "com.sohu.inputmethod.sogou.xiaomi",
            "com.baidu.input",
            "com.baidu.input_mi",
            "com.iflytek.inputmethod",
            "com.iflytek.inputmethod.miui",
        )

        private val IGNORE_LABELS = setOf(
            "完成", "支付成功", "付款成功", "收款成功", "转账成功", "交易成功", "支付完成", "支付已完成",
            "下单成功", "购买成功", "缴费成功", "充值成功", "扣款成功", "买单成功", "已支付", "已付款",
            "账单详情", "查看详情", "付款方式", "支付方式", "优惠", "立减", "实付", "实付款",
            "商家服务", "服务通知", "全部账单", "返回商家", "关闭", "知道了", "查看订单", "订单详情",
            "去看看", "领积分", "摇一摇", "开发票", "联系商户", "继续逛逛", "返回首页", "确定", "好的",
        )

        private val CHANNEL_HINTS = listOf(
            "花呗", "余额宝", "零钱通", "微信零钱", "零钱", "云闪付", "数字人民币", "小米钱包", "抖音支付", "美团支付", "QQ钱包",
            "招商银行", "工商银行", "建设银行", "农业银行", "中国银行",
            "交通银行", "浦发银行", "中信银行", "平安银行", "民生银行",
            "光大银行", "兴业银行", "广发银行", "邮储银行", "招行", "工行", "建行", "农行",
            "信用卡", "储蓄卡", "银行卡",
        )

        private val CURRENCY_STRICT = Regex("""^[-－+＋]?\s*[¥￥]\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s*元?$""")
        private val YUAN_SUFFIX = Regex("""^[-－+＋]?\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s*元$""")
        private val DECIMAL_AMOUNT = Regex("""^[-－+＋]?\s*(\d{1,3}(?:,\d{3})*\.\d{2}|\d+\.\d{2})$""")
        private val PURE_NUMBER = Regex("""^(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)$""")
        private val INLINE_PAID_AMOUNT = Regex("""(?:实付|实付款|已付|已支付|付款|支付|扣款|交易金额|支付金额|收款|转账)[：:\s]*[¥￥]?\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s*元?""")
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        val pkg = event.packageName?.toString() ?: return
        if (pkg == packageName || pkg in IGNORED_PACKAGES) return
        if (pkg.contains("launcher") || pkg.contains("inputmethod")) return

        val texts = ArrayList<String>(96)
        collectFromActiveWindows(event, texts, 180)
        if (texts.isEmpty()) return

        val hasStrong = texts.any { t -> STRONG_SUCCESS_ANCHORS.any { t.contains(it) } }
        val hasSoft = !hasStrong &&
            texts.any { t -> SOFT_SUCCESS_ANCHORS.any { t.contains(it) } } &&
            texts.any { t -> SOFT_CONFIRM_HINTS.any { t.contains(it) } }
        if (!hasStrong && !hasSoft) return

        // 严格过滤仍在输密码/待确认收银台页面
        val isPendingCheckout = texts.any { t -> ACTIVE_CHECKOUT_BLOCKERS.any { t.contains(it) } }
        if (isPendingCheckout) return

        val amount = extractAmount(texts) ?: return
        val appLabel = resolveAppLabel(pkg)
        val merchant = extractMerchant(texts, pkg, appLabel)
        val channel = extractChannel(texts, pkg, appLabel)
        val isIncome = texts.any {
            it.contains("收款成功") || it.contains("已收款") || it.contains("退款成功") || it.contains("已退回")
        }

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
            amountHint = amount,
        )

        if (added) {
            val label = if (merchant.isNotBlank()) "$merchant ¥$amount" else "¥$amount"
            CaptureNotifier.showCaptured(
                context = this,
                title = "✓ 已自动记账 · $label",
                subtitle = "$channel · 点此核对分类与账户",
            )
            mainHandler.post {
                Toast.makeText(applicationContext, "Money Flow 已自动记账：$label", Toast.LENGTH_SHORT).show()
            }
        }
    }

    override fun onInterrupt() {
        // no-op
    }

    private fun collectFromActiveWindows(event: AccessibilityEvent, out: MutableList<String>, limit: Int) {
        // 1. 优先采集当前活跃窗口
        val root = rootInActiveWindow
        if (root != null) {
            try {
                collectTexts(root, out, limit)
            } finally {
                @Suppress("DEPRECATION")
                root.recycle()
            }
        }
        // 2. 补充采集同屏弹窗/半屏支付浮窗（兼容抖音/拼多多/美团/支付宝半屏收银台）
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP && out.size < limit) {
            try {
                for (win in windows) {
                    if (win.type != AccessibilityWindowInfo.TYPE_APPLICATION) continue
                    val winRoot = win.root ?: continue
                    try {
                        if (winRoot.packageName?.toString() != packageName) {
                            collectTexts(winRoot, out, limit)
                        }
                    } finally {
                        @Suppress("DEPRECATION")
                        winRoot.recycle()
                    }
                    if (out.size >= limit) break
                }
            } catch (_: Exception) {
                // ignore multi-window access errors
            }
        }
        // 3. 兜底采集事件源节点
        if (out.isEmpty()) {
            val src = event.source
            if (src != null) {
                try {
                    collectTexts(src, out, limit)
                } finally {
                    @Suppress("DEPRECATION")
                    src.recycle()
                }
            }
        }
    }

    private fun collectTexts(node: AccessibilityNodeInfo?, out: MutableList<String>, limit: Int) {
        if (node == null || out.size >= limit) return
        val text = node.text?.toString()?.trim()
        if (!text.isNullOrEmpty() && text.length <= 80) {
            out.add(text)
        }
        val desc = node.contentDescription?.toString()?.trim()
        if (!desc.isNullOrEmpty() && desc != text && desc.length <= 60 &&
            (desc.contains("¥") || desc.contains("￥") || desc.contains("元") ||
                STRONG_SUCCESS_ANCHORS.any { desc.contains(it) })
        ) {
            out.add(desc)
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

    private fun isDistractorContext(prev: String, curr: String): Boolean {
        val ctx = "$prev $curr"
        return ctx.contains("优惠") || ctx.contains("立减") || ctx.contains("红包") ||
            ctx.contains("代金券") || ctx.contains("折扣") || ctx.contains("省了") ||
            ctx.contains("余额") || ctx.contains("积分") || ctx.contains("最高") || ctx.contains("免息")
    }

    private fun normalizePositiveAmount(raw: String): String? {
        val clean = raw.replace(",", "").trim()
        val num = clean.toDoubleOrNull() ?: return null
        if (num <= 0.0 || num > 1_000_000.0) return null
        return clean
    }

    private fun extractAmount(texts: List<String>): String? {
        // 1. 优先识别带明确「实付 / 已支付 / 支付金额」语义的行内金额
        for (i in texts.indices) {
            val t = texts[i]
            val prev = if (i > 0) texts[i - 1] else ""
            if (isDistractorContext(prev, t)) continue
            val m = INLINE_PAID_AMOUNT.find(t)
            if (m != null) {
                normalizePositiveAmount(m.groupValues[1])?.let { return it }
            }
        }

        // 2. 识别拆成相邻两节点的货币符号 + 数字（微信支付/支付宝最常见：["¥", "19.90"] 或 ["-¥", "20"]）
        for (i in 0 until texts.size - 1) {
            val t = texts[i]
            if (t == "¥" || t == "￥" || t == "-¥" || t == "-￥" || t == "¥-" || t == "￥-") {
                val prev = if (i > 0) texts[i - 1] else ""
                val next = texts[i + 1]
                if (isDistractorContext(prev, next)) continue
                val m = PURE_NUMBER.matchEntire(next)
                if (m != null) {
                    normalizePositiveAmount(m.groupValues[1])?.let { return it }
                }
            }
        }

        // 3. 识别标准独立货币节点（"¥19.90", "-¥19.90", "¥20", "19.90元"）
        for (i in texts.indices) {
            val t = texts[i]
            val prev = if (i > 0) texts[i - 1] else ""
            if (isDistractorContext(prev, t)) continue
            val m = CURRENCY_STRICT.matchEntire(t) ?: YUAN_SUFFIX.matchEntire(t)
            if (m != null) {
                normalizePositiveAmount(m.groupValues[1])?.let { return it }
            }
        }

        // 4. 兜底识别标准两位小数金额节点（如 "19.90", "-28.50"）
        for (i in texts.indices) {
            val t = texts[i]
            val prev = if (i > 0) texts[i - 1] else ""
            if (isDistractorContext(prev, t)) continue
            val m = DECIMAL_AMOUNT.matchEntire(t)
            if (m != null) {
                normalizePositiveAmount(m.groupValues[1])?.let { return it }
            }
        }
        return null
    }

    private fun resolveAppLabel(pkg: String): String {
        return try {
            val appInfo = packageManager.getApplicationInfo(pkg, 0)
            packageManager.getApplicationLabel(appInfo)?.toString()?.trim().orEmpty()
        } catch (_: Exception) {
            ""
        }
    }

    private fun extractMerchant(texts: List<String>, pkg: String, appLabel: String): String {
        for (i in 0 until texts.size - 1) {
            val t = texts[i]
            if (t == "收款方" || t == "商户" || t == "商户名称" || t == "商品" || t == "商品说明" || t.startsWith("收款方")) {
                val next = texts[i + 1]
                if (isCandidateMerchant(next)) return next
            }
        }
        val anchorIdx = texts.indexOfFirst { t ->
            STRONG_SUCCESS_ANCHORS.any { t.contains(it) } || SOFT_SUCCESS_ANCHORS.any { t.contains(it) }
        }
        if (anchorIdx >= 0) {
            val window = ((anchorIdx + 1) until minOf(texts.size, anchorIdx + 6)).toList() +
                (maxOf(0, anchorIdx - 2) until anchorIdx).toList()
            for (idx in window) {
                val candidate = texts[idx]
                if (isCandidateMerchant(candidate)) return candidate
            }
        }
        if (appLabel.isNotBlank() && appLabel != "微信" && appLabel != "支付宝") {
            return appLabel
        }
        return when (pkg) {
            "com.tencent.mm" -> "微信消费"
            "com.eg.android.AlipayGphone" -> "支付宝消费"
            "com.sankuai.meituan", "com.sankuai.meituan.takeoutnew" -> "美团消费"
            "com.jingdong.app.mall" -> "京东购物"
            "com.taobao.taobao" -> "淘宝购物"
            "com.xunmeng.pinduoduo" -> "拼多多购物"
            "com.ss.android.ugc.aweme" -> "抖音消费"
            "me.ele" -> "饿了么外卖"
            "com.sdu.didi.psnger" -> "滴滴出行"
            else -> appLabel.ifBlank { "消费" }
        }
    }

    private fun isCandidateMerchant(text: String): Boolean {
        if (text.length < 2 || text.length > 26) return false
        if (text in IGNORE_LABELS) return false
        if (CURRENCY_STRICT.matches(text) || YUAN_SUFFIX.matches(text) || DECIMAL_AMOUNT.matches(text) || PURE_NUMBER.matches(text)) return false
        if (text == "¥" || text == "￥" || text == "-¥" || text == "-￥") return false
        if (text.contains("优惠") || text.contains("立减") || text.contains("积分") || text.contains("奖励") || text.contains("红包")) return false
        if (CHANNEL_HINTS.any { text == it }) return false
        return true
    }

    private fun extractChannel(texts: List<String>, pkg: String, appLabel: String): String {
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
            "cn.gov.pbc.dcep" -> "数字人民币"
            "com.mipay.wallet" -> "小米钱包"
            else -> appLabel.ifBlank { "支付" }
        }
    }
}
