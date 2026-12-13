package com.moneyflow.app

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.service.notification.NotificationListenerService

/**
 * 手机重启后自动请求系统重新绑定通知监听服务，保障长期后台自动记账不中断。
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
        if (context == null) return
        val action = intent?.action ?: return
        if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                try {
                    NotificationListenerService.requestRebind(
                        ComponentName(context, PaymentNotificationListenerService::class.java),
                    )
                } catch (_: Exception) {
                    // ignore if notification listener is not enabled
                }
            }
        }
    }
}
