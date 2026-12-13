package com.moneyflow.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.text.TextUtils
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
import androidx.webkit.WebViewAssetLoader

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

        webView = WebView(this)
        setContentView(webView)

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
        webView.loadUrl("https://appassets.androidplatform.net/index.html")
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleShareIntent(intent)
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
                smsPermissionLauncher.launch(
                    arrayOf(Manifest.permission.RECEIVE_SMS, Manifest.permission.READ_SMS),
                )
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

        @JavascriptInterface
        fun getPendingCount(): Int {
            return PaymentQueue.count(this@MainActivity)
        }

        @JavascriptInterface
        fun getAppVersion(): String = "1.1.0"
    }
}
