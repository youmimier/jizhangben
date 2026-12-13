package com.moneyflow.app

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * 实时监听支付宝 / 微信支付 / 中国主流银行 App / 银行短信通知。
 * 自动过滤验证码、广告、普通聊天消息，只捕获含明确支付/入账关键词与金额的通知。
 */
class PaymentNotificationListenerService : NotificationListenerService() {

    companion object {
        private val WATCHED_PACKAGES = setOf(
            // 支付宝 / 微信 / 云闪付
            "com.eg.android.AlipayGphone",
            "com.tencent.mm",
            "com.unionpay",
            // 中国主流银行 App
            "cmb.pb",
            "com.cmbchina.ccd.pluto.cmbActivity",
            "com.icbc",
            "com.chinamworld.main",
            "com.android.bankabc",
            "com.chinamworld.bocmbci",
            "com.bankcomm.Bankcomm",
            "com.yitong.mbank.psbc",
            "cn.com.spdb.mobilebank.per",
            "com.pingan.paces.ccms",
            "com.ecitic.bank.mobile",
            "com.cib.cibmb",
            "cn.com.cmbc.newmbank",
            "com.cebbank.mobile.cemb",
            "com.cgbchina.xpt",
            // 常见短信应用
            "com.android.mms",
            "com.google.android.apps.messaging",
            "com.huawei.message",
            "com.hihonor.mms",
            "com.miui.mms",
            "com.coloros.mms",
            "com.vivo.message",
            "com.samsung.android.messaging",
            "com.oneplus.mms",
        )

        private val PAYMENT_KEYWORDS = listOf(
            "支付", "付款", "消费", "支出", "扣款", "扣费", "已付",
            "收款", "收入", "入账", "到账", "转出", "转入", "退款", "花呗", "工资",
        )

        private val IGNORE_KEYWORDS = listOf(
            "验证码", "校验码", "动态密码", "登录密码", "确认码", "取件码",
            "正在运行", "语音通话", "视频通话", "撤回了一条消息",
            "消费金", "代金券", "立减金", "优惠券", "待领取", "立即领取", "最高可借",
        )

        private val AMOUNT_PATTERN = Regex("""\d+(?:,\d{3})*(?:\.\d{1,2})?\s*(?:元|块|RMB|CNY)|[¥￥]\s*\d+(?:\.\d{1,2})?""", RegexOption.IGNORE_CASE)
    }

    private fun isWatchedPackage(pkg: String): Boolean {
        if (pkg in WATCHED_PACKAGES) return true
        val lower = pkg.lowercase()
        return lower.contains("mms") || lower.contains("sms") || lower.contains("messaging") || lower.contains("bank")
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        val pkg = sbn.packageName ?: return
        if (pkg == packageName) return
        if (!isWatchedPackage(pkg)) return

        val extras = sbn.notification?.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.trim().orEmpty()
        val text = (if (bigText.isNotBlank()) bigText else extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim().orEmpty())

        val combined = "$title $text".trim()
        if (combined.length < 4) return

        // 微信只捕获「微信支付 / 微信收款 / 财付通」相关通知，绝不误收好友聊天消息
        if (pkg == "com.tencent.mm") {
            val isWechatPay = title.contains("微信支付") || title.contains("微信收款") ||
                combined.contains("微信支付") || combined.contains("收款到账") || combined.contains("付款成功")
            if (!isWechatPay) return
        }

        // 排除验证码与干扰通知
        if (IGNORE_KEYWORDS.any { combined.contains(it) }) return

        // 必须同时命中支付/入账关键词 + 有效金额
        val hasPaymentKw = PAYMENT_KEYWORDS.any { combined.contains(it) }
        val hasAmount = AMOUNT_PATTERN.containsMatchIn(combined)
        if (!hasPaymentKw || !hasAmount) return

        val added = PaymentQueue.enqueue(
            context = this,
            pkg = pkg,
            title = title,
            text = text,
            timestamp = sbn.postTime.takeIf { it > 0 } ?: System.currentTimeMillis(),
        )
        if (added) {
            CaptureNotifier.showCaptured(
                context = this,
                title = "✓ 已自动记账",
                subtitle = (text.ifBlank { title }).take(42),
            )
        }
    }
}
