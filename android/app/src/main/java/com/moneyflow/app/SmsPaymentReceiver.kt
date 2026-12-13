package com.moneyflow.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Telephony
import android.widget.Toast

/**
 * 银行卡消费 / 入账短信实时直读接收器（普通权限弹窗一键允许，不受 Android 13 受限设置拦截）。
 */
class SmsPaymentReceiver : BroadcastReceiver() {

    companion object {
        private val PAYMENT_KEYWORDS = listOf(
            "消费", "支出", "支付", "付款", "扣款", "扣费", "刷卡",
            "收入", "入账", "到账", "收款", "工资", "退款", "转出", "转入",
        )
        private val IGNORE_KEYWORDS = listOf(
            "验证码", "校验码", "动态密码", "确认码", "取件码", "登录密码", "退订", "回T",
            "消费金", "代金券", "立减金", "优惠券", "待领取", "立即领取", "点击领取", "最高可借", "分期享", "邀请您", "最低还款",
        )
        private val AMOUNT_PATTERN = Regex("""\d+(?:,\d{3})*(?:\.\d{1,2})?\s*(?:元|RMB|CNY)|[¥￥]\s*\d+(?:\.\d{1,2})?""", RegexOption.IGNORE_CASE)
    }

    override fun onReceive(context: Context?, intent: Intent?) {
        if (context == null || intent?.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        val messages = Telephony.Sms.Intents.getMessagesFromIntent(intent) ?: return
        if (messages.isEmpty()) return

        val body = messages.joinToString("") { it.messageBody.orEmpty() }.trim()
        if (body.length < 6) return

        if (IGNORE_KEYWORDS.any { body.contains(it) }) return
        if (!PAYMENT_KEYWORDS.any { body.contains(it) }) return
        val amountMatch = AMOUNT_PATTERN.find(body) ?: return
        val amountNum = Regex("""\d+(?:,\d{3})*(?:\.\d{1,2})?""").find(amountMatch.value)?.value?.replace(",", "")

        val sender = messages.firstOrNull()?.originatingAddress.orEmpty()
        val added = PaymentQueue.enqueue(
            context = context,
            pkg = "android.sms",
            title = if (sender.isNotBlank()) "银行短信($sender)" else "银行短信",
            text = body,
            timestamp = System.currentTimeMillis(),
            amountHint = amountNum,
        )

        if (added) {
            CaptureNotifier.showCaptured(
                context = context,
                title = "✓ 银行短信已自动记账",
                subtitle = body.take(42),
            )
            Toast.makeText(context.applicationContext, "Money Flow 已自动识别银行短信记账", Toast.LENGTH_SHORT).show()
        }
    }
}
