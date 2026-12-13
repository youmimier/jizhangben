package com.moneyflow.app

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * 全软件通用通知栏支付监听引擎（解除 App 白名单限制）。
 * 覆盖微信支付、支付宝、云闪付、所有银行 App、短信、拼多多、美团、抖音、滴滴、京东、淘宝、
 * 小米钱包、数字人民币、QQ钱包等任意软件发出的真实扣款/支付/入账/退款通知。
 */
class PaymentNotificationListenerService : NotificationListenerService() {

    companion object {
        /** 纯聊天社交软件：仅允许明确的支付服务号/钱包通知，严防误收普通聊天 */
        private val CHAT_PACKAGES = setOf(
            "com.tencent.mm",
            "com.tencent.mobileqq",
            "com.tencent.tim",
            "com.tencent.wework",
            "com.alibaba.android.rimet",
            "com.ss.android.lark",
        )

        private val CHAT_PAY_HEADERS = listOf(
            "微信支付", "微信收款", "财付通", "QQ钱包", "微信转账", "零钱通",
            "支付成功", "付款成功", "收款到账", "扣款通知", "消费提醒", "退款通知", "自动扣费",
        )

        private val SYSTEM_SKIP_PREFIXES = listOf(
            "com.android.systemui",
            "com.android.providers",
            "com.miui.securitycenter",
            "com.miui.powerkeeper",
            "android",
        )

        private val PAYMENT_KEYWORDS = listOf(
            "支付成功", "付款成功", "支付", "付款", "消费", "支出", "扣款", "扣费", "已付", "实付",
            "收款", "收入", "入账", "到账", "转出", "转入", "退款", "花呗", "工资", "代扣", "刷卡", "买单",
        )

        private val IGNORE_KEYWORDS = listOf(
            "验证码", "校验码", "动态密码", "登录密码", "确认码", "取件码", "核销码",
            "正在运行", "语音通话", "视频通话", "撤回了一条消息", "正在下载", "更新完成",
            "消费金", "代金券", "立减金", "优惠券", "待领取", "立即领取", "点击领取",
            "最高可借", "额度", "免息", "分期享", "邀请您", "最低还款", "限时抢", "抽奖", "红包雨",
        )

        private val AMOUNT_PATTERN = Regex(
            """\d+(?:,\d{3})*(?:\.\d{1,2})?\s*(?:元|块|RMB|CNY)|[¥￥]\s*\d+(?:,\d{3})*(?:\.\d{1,2})?""",
            RegexOption.IGNORE_CASE,
        )
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        val pkg = sbn.packageName ?: return
        if (pkg == packageName) return
        if (SYSTEM_SKIP_PREFIXES.any { pkg == it || pkg.startsWith("$it.") }) return
        if (sbn.isOngoing) return

        val extras = sbn.notification?.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.trim().orEmpty()
        val text = if (bigText.isNotBlank()) bigText else extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim().orEmpty()

        val combined = "$title $text".trim()
        if (combined.length < 4) return

        // 聊天软件严格校验是否为支付服务通知，绝不误收好友消息
        if (pkg in CHAT_PACKAGES) {
            val isPayNotice = CHAT_PAY_HEADERS.any { title.contains(it) || combined.contains(it) }
            if (!isPayNotice) return
        }

        // 排除验证码、广告、优惠券等干扰通知
        if (IGNORE_KEYWORDS.any { combined.contains(it) }) return

        // 必须同时命中支付/入账关键词 + 有效金额
        val hasPaymentKw = PAYMENT_KEYWORDS.any { combined.contains(it) }
        val amountMatch = AMOUNT_PATTERN.find(combined) ?: return
        if (!hasPaymentKw) return

        val amountNum = Regex("""\d+(?:,\d{3})*(?:\.\d{1,2})?""").find(amountMatch.value)?.value?.replace(",", "")
        val appLabel = resolveAppLabel(pkg)
        val enrichedTitle = if (appLabel.isNotBlank() && !title.contains(appLabel)) "$appLabel $title".trim() else title

        val added = PaymentQueue.enqueue(
            context = this,
            pkg = pkg,
            title = enrichedTitle,
            text = text,
            timestamp = sbn.postTime.takeIf { it > 0 } ?: System.currentTimeMillis(),
            amountHint = amountNum,
        )
        if (added) {
            CaptureNotifier.showCaptured(
                context = this,
                title = "✓ 已自动记账${if (amountNum != null) " · ¥$amountNum" else ""}",
                subtitle = (text.ifBlank { enrichedTitle }).take(44),
            )
        }
    }

    private fun resolveAppLabel(pkg: String): String {
        return try {
            val info = packageManager.getApplicationInfo(pkg, 0)
            packageManager.getApplicationLabel(info)?.toString()?.trim().orEmpty()
        } catch (_: Exception) {
            ""
        }
    }
}
