package com.moneyflow.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.PowerManager
import android.provider.MediaStore
import android.provider.Settings
import android.provider.Telephony
import android.text.TextUtils
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.webkit.WebViewAssetLoader
import java.io.File

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private var filePathCallback: ValueCallback<Array<Uri>>? = null

    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val callback = filePathCallback ?: return@registerForActivityResult
            filePathCallback = null
            val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
            callback.onReceiveValue(uris)
        }

    private val smsPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
            notifyStatusChanged()
        }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        webView = WebView(this).apply {
            overScrollMode = View.OVER_SCROLL_NEVER
        }
        setContentView(webView)
        applySystemBars(false)

        val assetLoader = WebViewAssetLoader.Builder()
            .setDomain("appassets.androidplatform.net")
            .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            cacheMode = WebSettings.LOAD_DEFAULT
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }

        webView.addJavascriptInterface(NativeBridge(), "MoneyFlowNative")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest,
            ): Boolean {
                val url = request.url
                if (url.host != "appassets.androidplatform.net" && (url.scheme == "https" || url.scheme == "http")) {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, url))
                        return true
                    } catch (_: Exception) {
                        return false
                    }
                }
                return false
            }

            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest,
            ): WebResourceResponse? {
                val url = request.url
                if (url.host == "appassets.androidplatform.net") {
                    val path = url.path ?: "/"
                    val mappedPath = if (path == "/" || !path.contains('.')) {
                        "/www/index.html"
                    } else if (path.startsWith("/www/")) {
                        path
                    } else {
                        "/www$path"
                    }
                    val mappedUri = url.buildUpon().path(mappedPath).build()
                    return assetLoader.shouldInterceptRequest(mappedUri)
                }
                return super.shouldInterceptRequest(view, request)
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                params: FileChooserParams?,
            ): Boolean {
                filePathCallback?.onReceiveValue(null)
                filePathCallback = callback
                return try {
                    val intent = params?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                    }
                    fileChooserLauncher.launch(intent)
                    true
                } catch (_: Exception) {
                    filePathCallback = null
                    false
                }
            }
        }

        PaymentQueue.onCapturedListener = {
            runOnUiThread {
                webView.evaluateJavascript("window.__onAndroidPaymentCaptured && window.__onAndroidPaymentCaptured();", null)
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        handleShareIntent(intent)
        webView.loadUrl(buildStartUrl(intent))
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleShareIntent(intent)
        val action = intent.getStringExtra("route_action")
        if (!action.isNullOrBlank()) {
            webView.evaluateJavascript("window.__onAndroidShortcut && window.__onAndroidShortcut('$action');", null)
        }
    }

    private fun buildStartUrl(intent: Intent?): String {
        return when (intent?.getStringExtra("route_action")) {
            "expense" -> "https://appassets.androidplatform.net/?shortcut=expense"
            "income" -> "https://appassets.androidplatform.net/?shortcut=income"
            "transfer" -> "https://appassets.androidplatform.net/?shortcut=transfer"
            "capture" -> "https://appassets.androidplatform.net/?shortcut=capture"
            else -> "https://appassets.androidplatform.net/"
        }
    }

    private fun applySystemBars(isDark: Boolean) {
        val bg = if (isDark) Color.parseColor("#000000") else Color.parseColor("#F2F2F7")
        val navBg = if (isDark) Color.parseColor("#1C1C1E") else Color.parseColor("#FFFFFF")
        window.statusBarColor = bg
        window.navigationBarColor = navBg
        val ctrl = WindowCompat.getInsetsController(window, window.decorView)
        ctrl.isAppearanceLightStatusBars = !isDark
        ctrl.isAppearanceLightNavigationBars = !isDark
    }

    override fun onResume() {
        super.onResume()
        notifyStatusChanged()
        webView.evaluateJavascript("window.__onAndroidPaymentCaptured && window.__onAndroidPaymentCaptured();", null)
    }

    override fun onDestroy() {
        PaymentQueue.onCapturedListener = null
        super.onDestroy()
    }

    private fun notifyStatusChanged() {
        runOnUiThread {
            webView.evaluateJavascript("window.dispatchEvent(new Event('moneyflow-native-status'));", null)
        }
    }

    private fun handleShareIntent(intent: Intent?) {
        if (intent?.action == Intent.ACTION_SEND && intent.type == "text/plain") {
            val sharedText = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim().orEmpty()
            if (sharedText.isNotEmpty()) {
                PaymentQueue.enqueue(
                    context = this,
                    pkg = "android.share",
                    title = "系统分享",
                    text = sharedText,
                    timestamp = System.currentTimeMillis(),
                )
            }
        }
    }

    private fun checkAccessibilityEnabled(): Boolean {
        val enabled = Settings.Secure.getString(
            contentResolver,
            Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
        ) ?: return false
        val target = "$packageName/${PaymentAccessibilityService::class.java.name}"
        val shortTarget = "$packageName/.PaymentAccessibilityService"
        val splitter = TextUtils.SimpleStringSplitter(':')
        splitter.setString(enabled)
        while (splitter.hasNext()) {
            val svc = splitter.next()
            if (svc.equals(target, ignoreCase = true) || svc.equals(shortTarget, ignoreCase = true)) {
                return true
            }
        }
        return false
    }

    inner class NativeBridge {
        @JavascriptInterface
        fun isNativeApp(): Boolean = true

        @JavascriptInterface
        fun isSmsPermissionGranted(): Boolean {
            val receive = ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.RECEIVE_SMS)
            val read = ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.READ_SMS)
            return receive == PackageManager.PERMISSION_GRANTED && read == PackageManager.PERMISSION_GRANTED
        }

        @JavascriptInterface
        fun requestSmsPermission() {
            runOnUiThread {
                val perms = mutableListOf(
                    Manifest.permission.RECEIVE_SMS,
                    Manifest.permission.READ_SMS,
                )
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    perms.add(Manifest.permission.POST_NOTIFICATIONS)
                }
                smsPermissionLauncher.launch(perms.toTypedArray())
            }
        }

        @JavascriptInterface
        fun isIgnoringBatteryOptimizations(): Boolean {
            val pm = getSystemService(POWER_SERVICE) as? PowerManager ?: return true
            return pm.isIgnoringBatteryOptimizations(packageName)
        }

        @SuppressLint("BatteryLife")
        @JavascriptInterface
        fun requestIgnoreBatteryOptimizations() {
            runOnUiThread {
                try {
                    val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                        data = Uri.parse("package:$packageName")
                    }
                    startActivity(intent)
                } catch (_: Exception) {
                    openAppDetailsSettings()
                }
            }
        }

        @JavascriptInterface
        fun isAccessibilityEnabled(): Boolean = checkAccessibilityEnabled()

        @JavascriptInterface
        fun openAccessibilitySettings() {
            runOnUiThread {
                try {
                    startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
                } catch (_: Exception) {
                    startActivity(Intent(Settings.ACTION_SETTINGS))
                }
            }
        }

        @JavascriptInterface
        fun openAppDetailsSettings() {
            runOnUiThread {
                try {
                    val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                        data = Uri.fromParts("package", packageName, null)
                    }
                    startActivity(intent)
                } catch (_: Exception) {
                    startActivity(Intent(Settings.ACTION_SETTINGS))
                }
            }
        }

        @JavascriptInterface
        fun isNotificationAccessEnabled(): Boolean {
            return NotificationManagerCompat.getEnabledListenerPackages(this@MainActivity)
                .contains(packageName)
        }

        @JavascriptInterface
        fun openNotificationAccessSettings() {
            runOnUiThread {
                try {
                    startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
                } catch (_: Exception) {
                    startActivity(Intent(Settings.ACTION_SETTINGS))
                }
            }
        }

        @JavascriptInterface
        fun drainPendingPayments(): String {
            return PaymentQueue.drain(this@MainActivity)
        }

        /**
         * 一键扫描手机收件箱近 N 天银行消费/入账短信，返回 JSON 数组供前端自动解析补录并去重。
         */
        @JavascriptInterface
        fun scanRecentBankSms(days: Int): String {
            if (!isSmsPermissionGranted()) return "[]"
            val safeDays = days.coerceIn(1, 90)
            val cutoffMs = System.currentTimeMillis() - safeDays * 86_400_000L
            val results = org.json.JSONArray()
            val paymentKw = listOf("消费", "支出", "支付", "付款", "扣款", "扣费", "刷卡", "收入", "入账", "到账", "工资", "退款", "转出", "转入")
            val ignoreKw = listOf(
                "验证码", "校验码", "动态密码", "确认码", "取件码", "登录密码", "退订", "回T",
                "消费金", "代金券", "立减金", "优惠券", "待领取", "立即领取", "点击领取", "最高可借", "分期享", "邀请您", "最低还款",
            )
            val amountRe = Regex("""\d+(?:,\d{3})*(?:\.\d{1,2})?\s*(?:元|RMB|CNY)|[¥￥]\s*\d+(?:\.\d{1,2})?""", RegexOption.IGNORE_CASE)

            try {
                val cursor = contentResolver.query(
                    Telephony.Sms.Inbox.CONTENT_URI,
                    arrayOf(Telephony.Sms._ID, Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE),
                    "${Telephony.Sms.DATE} >= ?",
                    arrayOf(cutoffMs.toString()),
                    "${Telephony.Sms.DATE} DESC",
                )
                cursor?.use { c ->
                    val idxId = c.getColumnIndex(Telephony.Sms._ID)
                    val idxAddr = c.getColumnIndex(Telephony.Sms.ADDRESS)
                    val idxBody = c.getColumnIndex(Telephony.Sms.BODY)
                    val idxDate = c.getColumnIndex(Telephony.Sms.DATE)
                    var scanned = 0
                    while (c.moveToNext() && scanned < 300 && results.length() < 80) {
                        scanned += 1
                        val body = if (idxBody >= 0) c.getString(idxBody)?.trim().orEmpty() else ""
                        if (body.length < 8) continue
                        if (ignoreKw.any { body.contains(it) }) continue
                        if (!paymentKw.any { body.contains(it) }) continue
                        if (!amountRe.containsMatchIn(body)) continue

                        val id = if (idxId >= 0) c.getString(idxId).orEmpty() else scanned.toString()
                        val addr = if (idxAddr >= 0) c.getString(idxAddr).orEmpty() else ""
                        val ts = if (idxDate >= 0) c.getLong(idxDate) else System.currentTimeMillis()

                        val obj = org.json.JSONObject().apply {
                            put("id", "sms-$id")
                            put("pkg", "android.sms")
                            put("title", if (addr.isNotBlank()) "银行短信($addr)" else "银行短信")
                            put("text", body)
                            put("timestamp", ts)
                        }
                        results.put(obj)
                    }
                }
            } catch (_: Exception) {
                return "[]"
            }
            return results.toString()
        }

        @JavascriptInterface
        fun getPendingCount(): Int {
            return PaymentQueue.count(this@MainActivity)
        }

        @JavascriptInterface
        fun readClipboardText(): String {
            return try {
                val cm = getSystemService(CLIPBOARD_SERVICE) as? ClipboardManager ?: return ""
                val item = cm.primaryClip?.getItemAt(0) ?: return ""
                item.coerceToText(this@MainActivity)?.toString()?.trim().orEmpty()
            } catch (_: Exception) {
                ""
            }
        }

        /** 原生导出 JSON/CSV 备份到手机 Download/MoneyFlow 目录（修复 Android WebView 忽略 blob 下载的问题） */
        @JavascriptInterface
        fun saveFileToDownloads(filename: String, content: String, mimeType: String): Boolean {
            return try {
                val safeName = filename.replace(Regex("""[^a-zA-Z0-9._\-\u4e00-\u9fa5]"""), "_")
                val bytes = content.toByteArray(Charsets.UTF_8)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val values = ContentValues().apply {
                        put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                        put(MediaStore.Downloads.MIME_TYPE, mimeType)
                        put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/MoneyFlow")
                    }
                    val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return false
                    contentResolver.openOutputStream(uri)?.use { it.write(bytes) } ?: return false
                    true
                } else {
                    @Suppress("DEPRECATION")
                    val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "MoneyFlow")
                    dir.mkdirs()
                    File(dir, safeName).writeBytes(bytes)
                    true
                }
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun setSystemBarsTheme(isDark: Boolean) {
            runOnUiThread {
                applySystemBars(isDark)
            }
        }

        @JavascriptInterface
        fun openAutoStartSettings() {
            runOnUiThread {
                val miuiIntents = listOf(
                    Intent().setClassName(
                        "com.miui.securitycenter",
                        "com.miui.permcenter.autostart.AutoStartManagementActivity",
                    ),
                    Intent("miui.intent.action.OP_AUTO_START").addCategory(Intent.CATEGORY_DEFAULT),
                )
                for (intent in miuiIntents) {
                    try {
                        startActivity(intent)
                        return@runOnUiThread
                    } catch (_: Exception) {
                        // try next
                    }
                }
                openAppDetailsSettings()
            }
        }

        @JavascriptInterface
        fun requestPostNotifications() {
            runOnUiThread {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    smsPermissionLauncher.launch(arrayOf(Manifest.permission.POST_NOTIFICATIONS))
                }
            }
        }

        @JavascriptInterface
        fun getAppVersion(): String = "3.1.0"
    }
}
