package com.tessera.atlas

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.os.SystemClock
import android.provider.OpenableColumns
import android.provider.Settings
import android.view.HapticFeedbackConstants
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.UUID

class MainActivity : TauriActivity() {
  private val prefsName = "loreweft_ui_prefs"
  private val keyIsLight = "is_light_theme"
  private val keyBgHex = "theme_bg_hex"
  private val keyNotifPrompted = "notif_permission_prompted"
  private val reqPostNotifications = 4102

  private var attachedWebView: WebView? = null
  private var lastClampedFontScale: Float = 1.0f
  private var currentBgColor: Int = Color.parseColor("#0A0D14")
  private var suppressVolumeKeyUpUntilMs: Long = 0L
  private var focusEventReceiver: BroadcastReceiver? = null
  private var networkCallback: ConnectivityManager.NetworkCallback? = null
  @Volatile
  private var lastNetworkStatusJson: String? = null
  private var lastAppliedImeVisible: Boolean? = null
  private var latestImeVisible: Boolean = false
  private var lastFlushElapsedMs: Long = 0L
  private lateinit var backPressedCallback: OnBackPressedCallback

  companion object {
    @Volatile
    private var suppressNextBubbleOnStop = false

    fun suppressNextBubble() {
      suppressNextBubbleOnStop = true
    }
  }

  @Volatile
  private var pendingNotificationTap = false

  override fun onCreate(savedInstanceState: Bundle?) {
    TesseraFocusService.mainActivityAlive = true
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)

    lastClampedFontScale = computeClampedFontScale(resources.configuration)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      val lp = window.attributes
      lp.layoutInDisplayCutoutMode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
      } else {
        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
      }
      window.attributes = lp
    }

    @Suppress("DEPRECATION")
    window.statusBarColor = Color.TRANSPARENT
    @Suppress("DEPRECATION")
    window.navigationBarColor = Color.TRANSPARENT
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      window.isNavigationBarContrastEnforced = false
    }

    val prefs = getSharedPreferences(prefsName, Context.MODE_PRIVATE)
    val systemDark =
      (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    val savedLight =
      if (prefs.contains(keyIsLight)) prefs.getBoolean(keyIsLight, !systemDark) else !systemDark
    val defaultBg = if (savedLight) "#F6F8FC" else "#0A0D14"
    val savedBg = prefs.getString(keyBgHex, defaultBg) ?: defaultBg
    applySystemBarTheme(savedLight, savedBg)

    val content = findViewById<View>(android.R.id.content)
    if (content != null) {
      ViewCompat.setOnApplyWindowInsetsListener(content) { v, windowInsets ->
        val bars = windowInsets.getInsets(
          WindowInsetsCompat.Type.systemBars()
            or WindowInsetsCompat.Type.displayCutout()
            or WindowInsetsCompat.Type.ime()
        )
        v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
        val imeVisible = windowInsets.isVisible(WindowInsetsCompat.Type.ime())
        latestImeVisible = imeVisible
        val wv = attachedWebView ?: findWebView(v)
        if (wv != null && lastAppliedImeVisible != imeVisible) {
          lastAppliedImeVisible = imeVisible
          wv.post {
            wv.evaluateJavascript(
              "document.documentElement.classList.toggle('atlas-ime-open', $imeVisible);",
              null
            )
          }
        }
        WindowInsetsCompat.CONSUMED
      }
      ViewCompat.requestApplyInsets(content)
    }

    if (Build.VERSION.SDK_INT >= 33) {
      val alreadyPrompted = prefs.getBoolean(keyNotifPrompted, false)
      if (!alreadyPrompted && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
        prefs.edit().putBoolean(keyNotifPrompted, true).apply()
        ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.POST_NOTIFICATIONS), reqPostNotifications)
      }
    }

    registerFocusEventReceiver()
    registerConnectivityCallback()

    backPressedCallback = object : OnBackPressedCallback(false) {
      override fun handleOnBackPressed() {
        val wv = attachedWebView ?: content?.let { findWebView(it) }
        if (wv == null) {
          moveTaskToBack(true)
          return
        }
        wv.evaluateJavascript("Boolean(window.__atlasHandleBack ? window.__atlasHandleBack() : (window.__loreweftHandleBack && window.__loreweftHandleBack()))") { result ->
          if (result != "true") {
            moveTaskToBack(true)
          }
        }
      }
    }
    onBackPressedDispatcher.addCallback(this, backPressedCallback)

    content?.post { attachJsBridge(content) }
    handleNotificationLaunchIntent(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    handleNotificationLaunchIntent(intent)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    configureWebView(webView)
  }

  private fun dispatchWindowFocusEvent() {
    attachedWebView?.post {
      attachedWebView?.evaluateJavascript(
        "window.dispatchEvent(new Event('focus'))",
        null
      )
    }
  }

  override fun onStart() {
    super.onStart()
    suppressNextBubbleOnStop = false
    if (TesseraFocusService.isTimerActive()) {
      val hide = Intent(this, TesseraFocusService::class.java).apply {
        action = TesseraFocusService.ACTION_HIDE_BUBBLE
      }
      try {
        startService(hide)
      } catch (_: Exception) {
      }
    }
    dispatchWindowFocusEvent()
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    val nextScale = computeClampedFontScale(newConfig)
    if (nextScale != lastClampedFontScale) {
      lastClampedFontScale = nextScale
      attachedWebView?.post {
        attachedWebView?.evaluateJavascript(
          "window.__loreweftOnOsFontScale && window.__loreweftOnOsFontScale($nextScale); window.__tesseraOnOsFontScale && window.__tesseraOnOsFontScale($nextScale);",
          null
        )
      }
    }
  }

  override fun onRequestPermissionsResult(
    requestCode: Int,
    permissions: Array<out String>,
    grantResults: IntArray
  ) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    if (requestCode == reqPostNotifications) {
      attachedWebView?.post {
        attachedWebView?.evaluateJavascript(
          "window.dispatchEvent(new Event('focus'))",
          null
        )
      }
    }
  }

  override fun onPause() {
    TesseraFocusService.mainActivityResumed = false
    flushPendingWebWrites()
    super.onPause()
  }

  override fun onResume() {
    super.onResume()
    TesseraFocusService.mainActivityResumed = true
    suppressNextBubbleOnStop = false
    emitNetworkStatusToWebView(force = true)
    attachedWebView?.post {
      attachedWebView?.evaluateJavascript(
        "window.__tesseraCheckPendingFocusActions && window.__tesseraCheckPendingFocusActions();",
        null
      )
    }
    dispatchWindowFocusEvent()
  }

  override fun onStop() {
    super.onStop()
    val shouldSuppress = suppressNextBubbleOnStop
    val activeOrPersisted = TesseraFocusService.hasActiveOrPersistedTimer(this)
    val bubbleEnabled = TesseraFocusService.isFloatingBubbleEnabled(this)
    val canDrawOverlays = Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this)
    android.util.Log.d(
      "TesseraMainActivity",
      "onStop: suppress=$shouldSuppress activeOrPersisted=$activeOrPersisted bubbleEnabled=$bubbleEnabled canDrawOverlays=$canDrawOverlays"
    )
    if (shouldSuppress) {
      suppressNextBubbleOnStop = false
      return
    }
    if (canDrawOverlays && FocusServiceLogic.shouldShowBubbleOnStop(
        false,
        activeOrPersisted,
        bubbleEnabled
      )) {
      val show = Intent(this, TesseraFocusService::class.java).apply {
        action = TesseraFocusService.ACTION_SHOW_BUBBLE
      }
      try {
        startService(show)
      } catch (err: IllegalStateException) {
        android.util.Log.w("TesseraMainActivity", "startService(ACTION_SHOW_BUBBLE) failed; retrying foreground", err)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          show.putExtra(TesseraFocusService.EXTRA_STARTED_AS_FOREGROUND, true)
          try {
            ContextCompat.startForegroundService(this, show)
          } catch (fgErr: Exception) {
            android.util.Log.w("TesseraMainActivity", "startForegroundService(ACTION_SHOW_BUBBLE) failed", fgErr)
          }
        }
      } catch (err: Exception) {
        android.util.Log.w("TesseraMainActivity", "startService(ACTION_SHOW_BUBBLE) failed", err)
      }
    }
  }

  override fun onDestroy() {
    TesseraFocusService.mainActivityResumed = false
    TesseraFocusService.mainActivityAlive = false
    unregisterConnectivityCallback()
    focusEventReceiver?.let {
      try {
        unregisterReceiver(it)
      } catch (_: Exception) {
      }
      focusEventReceiver = null
    }
    super.onDestroy()
  }

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    val keyCode = event.keyCode
    val isVolumeKey = keyCode == KeyEvent.KEYCODE_VOLUME_UP ||
      keyCode == KeyEvent.KEYCODE_VOLUME_DOWN ||
      keyCode == KeyEvent.KEYCODE_VOLUME_MUTE
    if (isVolumeKey) {
      if (TesseraFocusService.isAlarmRinging()) {
        if (event.action == KeyEvent.ACTION_DOWN) {
          suppressVolumeKeyUpUntilMs = SystemClock.elapsedRealtime() + 800L
          silenceRingingAlarm()
        }
        return true
      }
      if (event.action == KeyEvent.ACTION_UP && SystemClock.elapsedRealtime() <= suppressVolumeKeyUpUntilMs) {
        return true
      }
    }
    return super.dispatchKeyEvent(event)
  }

  private fun silenceRingingAlarm() {
    val dismiss = Intent(this, TesseraFocusService::class.java).apply {
      action = TesseraFocusService.ACTION_DISMISS_ALARM
    }
    try {
      startService(dismiss)
    } catch (_: Exception) {
    }
    attachedWebView?.post {
      attachedWebView?.evaluateJavascript(
        "(function(){ if (typeof window.__tesseraSilenceAlarm === 'function') window.__tesseraSilenceAlarm(); })()",
        null
      )
    }
  }

  private fun handleNotificationLaunchIntent(intent: Intent?) {
    if (intent != null && intent.getBooleanExtra(TesseraFocusService.EXTRA_FROM_NOTIFICATION, false)) {
      intent.removeExtra(TesseraFocusService.EXTRA_FROM_NOTIFICATION)
      pendingNotificationTap = true
      silenceRingingAlarm()
      attachedWebView?.post {
        attachedWebView?.evaluateJavascript(
          "(function(){ if (typeof window.__tesseraOnNotificationTap === 'function') window.__tesseraOnNotificationTap(); })()",
          null
        )
      }
    }
  }

  private fun registerFocusEventReceiver() {
    val receiver = object : BroadcastReceiver() {
      override fun onReceive(context: Context?, intent: Intent?) {
        val action = intent?.action ?: return
        if (TesseraFocusService.ACTION_ALARM_DISMISSED == action) {
          emitNativeEventToWeb("alarmDismissed", JSONObject())
        } else if (TesseraFocusService.ACTION_FOCUS_COMPLETED == action) {
          val title = intent.getStringExtra(TesseraFocusService.EXTRA_TITLE) ?: "Deep Focus"
          val payload = JSONObject().put("title", title)
          emitNativeEventToWeb("focusCompleted", payload)
        } else if (TesseraFocusService.ACTION_NATIVE_FOCUS_ACTION == action) {
          val controlAction = intent.getStringExtra(TesseraFocusService.EXTRA_CONTROL_ACTION) ?: return
          val safeAction = JSONObject.quote(controlAction)
          attachedWebView?.post {
            attachedWebView?.evaluateJavascript(
              "window.__tesseraOnNativeFocusAction && window.__tesseraOnNativeFocusAction($safeAction);",
              null
            )
          }
        }
      }
    }
    focusEventReceiver = receiver
    val filter = IntentFilter().apply {
      addAction(TesseraFocusService.ACTION_FOCUS_COMPLETED)
      addAction(TesseraFocusService.ACTION_ALARM_DISMISSED)
      addAction(TesseraFocusService.ACTION_NATIVE_FOCUS_ACTION)
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
    } else {
      @Suppress("UnspecifiedRegisterReceiverFlag")
      registerReceiver(receiver, filter)
    }
  }

  private fun emitNativeEventToWeb(eventName: String, payload: JSONObject) {
    val safeName = JSONObject.quote(eventName)
    val safePayload = payload.toString()
    attachedWebView?.post {
      attachedWebView?.evaluateJavascript(
        "window.__tesseraOnNativeEvent && window.__tesseraOnNativeEvent($safeName, $safePayload);",
        null
      )
    }
  }

  private fun flushPendingWebWrites() {
    val nowElapsed = SystemClock.elapsedRealtime()
    if (nowElapsed - lastFlushElapsedMs < 1500L) return
    lastFlushElapsedMs = nowElapsed
    val script =
      "window.__loreweftFlushPendingWrites && window.__loreweftFlushPendingWrites(); window.__tesseraFlushPendingWrites && window.__tesseraFlushPendingWrites();"
    val wv = attachedWebView ?: return
    if (android.os.Looper.myLooper() == android.os.Looper.getMainLooper()) {
      wv.evaluateJavascript(script, null)
    } else {
      wv.post {
        wv.evaluateJavascript(script, null)
      }
    }
  }

  private fun computeNetworkStatusJson(): JSONObject {
    val status = JSONObject()
    try {
      val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
      val active = cm?.activeNetwork
      val caps = if (active != null) cm.getNetworkCapabilities(active) else null
      val online = caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
      val validated = if (caps != null) {
        caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
      } else {
        false
      }
      val metered = caps == null || !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
      val transport: Any = when {
        !online || caps == null -> JSONObject.NULL
        caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
        caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
        caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
        caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "vpn"
        else -> "other"
      }
      status.put("online", online)
      status.put("validated", validated)
      status.put("metered", metered)
      status.put("transport", transport)
    } catch (_: SecurityException) {
      status.put("online", true)
      status.put("validated", true)
      status.put("metered", false)
      status.put("transport", JSONObject.NULL)
    } catch (_: Exception) {
      status.put("online", false)
      status.put("validated", false)
      status.put("metered", true)
      status.put("transport", JSONObject.NULL)
    }
    return status
  }

  private fun emitNetworkStatusToWebView(force: Boolean = false) {
    val json = computeNetworkStatusJson().toString()
    if (!force && json == lastNetworkStatusJson) return
    lastNetworkStatusJson = json
    val wv = attachedWebView ?: return
    val script =
      "(function(d){window.__atlasNetworkStatus=d;if(typeof window.__atlasOnConnectivity==='function'){window.__atlasOnConnectivity(d);}window.dispatchEvent(new CustomEvent('atlas:network-change',{detail:d}));})($json);"
    wv.post {
      wv.evaluateJavascript(script, null)
    }
  }

  private fun registerConnectivityCallback() {
    val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
    val cb = object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(network: Network) {
        emitNetworkStatusToWebView()
      }

      override fun onLost(network: Network) {
        emitNetworkStatusToWebView()
      }

      override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
        emitNetworkStatusToWebView()
      }

      override fun onUnavailable() {
        emitNetworkStatusToWebView()
      }
    }
    try {
      cm.registerDefaultNetworkCallback(cb)
      networkCallback = cb
    } catch (err: Exception) {
      android.util.Log.w("TesseraMainActivity", "registerDefaultNetworkCallback failed", err)
    }
  }

  private fun unregisterConnectivityCallback() {
    val cb = networkCallback ?: return
    networkCallback = null
    try {
      val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
      cm?.unregisterNetworkCallback(cb)
    } catch (_: Exception) {
    }
  }

  private fun computeClampedFontScale(config: Configuration): Float {
    return config.fontScale.coerceIn(0.85f, 1.35f)
  }

  @SuppressLint("JavascriptInterface")
  private fun configureWebView(webView: WebView) {
    if (attachedWebView === webView) return
    attachedWebView = webView
    webView.setBackgroundColor(currentBgColor)
    // Lock WebView textZoom to 100 so Android 14+ non-linear sp scaling never double-multiplies CSS sizes.
    webView.settings.textZoom = 100
    webView.addJavascriptInterface(AndroidBridge(), "LoreweftAndroid")
    webView.addJavascriptInterface(TesseraAndroidBridge(), "TesseraAndroid")
    lastAppliedImeVisible = latestImeVisible
    val imeNow = latestImeVisible
    webView.post {
      webView.evaluateJavascript(
        "document.documentElement.classList.toggle('atlas-ime-open', $imeNow);",
        null
      )
    }
    emitNetworkStatusToWebView(force = true)
  }

  private fun attachJsBridge(root: View) {
    val wv = findWebView(root)
    if (wv != null) {
      configureWebView(wv)
    }
  }

  private fun findWebView(view: View): WebView? {
    if (view is WebView) return view
    if (view is ViewGroup) {
      for (i in 0 until view.childCount) {
        val found = findWebView(view.getChildAt(i))
        if (found != null) return found
      }
    }
    return null
  }

  private fun applySystemBarTheme(isLight: Boolean, bgHex: String) {
    getSharedPreferences(prefsName, Context.MODE_PRIVATE)
      .edit()
      .putBoolean(keyIsLight, isLight)
      .putString(keyBgHex, bgHex)
      .apply()

    val parsedColor = try {
      Color.parseColor(bgHex)
    } catch (_: Exception) {
      if (isLight) Color.parseColor("#F6F8FC") else Color.parseColor("#0A0D14")
    }
    currentBgColor = parsedColor

    val decor = window.decorView
    decor.setBackgroundColor(parsedColor)
    findViewById<View>(android.R.id.content)?.setBackgroundColor(parsedColor)
    attachedWebView?.setBackgroundColor(parsedColor)

    val controller = WindowCompat.getInsetsController(window, decor)
    controller.isAppearanceLightStatusBars = isLight
    controller.isAppearanceLightNavigationBars = isLight
  }

  private fun openNotificationSettingsFallback() {
    try {
      suppressNextBubble()
      val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
        putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      startActivity(intent)
    } catch (_: Exception) {
      suppressNextBubbleOnStop = false
    }
  }

  inner class AndroidBridge {
    @JavascriptInterface
    fun setSystemBarTheme(isLight: Boolean, bgHex: String) {
      runOnUiThread {
        applySystemBarTheme(isLight, bgHex)
      }
    }

    @JavascriptInterface
    fun openExternalUrl(url: String) {
      runOnUiThread {
        try {
          val uri = Uri.parse(url)
          val scheme = uri.scheme?.lowercase()
          if (scheme !in setOf("https", "http", "mailto")) {
            android.util.Log.w("LoreweftAndroid", "Blocked disallowed URL scheme: $scheme")
            return@runOnUiThread
          }
          val intent = Intent(Intent.ACTION_VIEW, uri).apply {
            addCategory(Intent.CATEGORY_BROWSABLE)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
          suppressNextBubble()
          startActivity(intent)
        } catch (err: Exception) {
          suppressNextBubbleOnStop = false
          android.util.Log.e("LoreweftAndroid", "Failed to open external URL: $url", err)
          try {
            val uri = Uri.parse(url)
            if (uri.scheme?.lowercase() in setOf("https", "http", "mailto")) {
              suppressNextBubble()
              startActivity(Intent.createChooser(Intent(Intent.ACTION_VIEW, uri), "Open in browser"))
            }
          } catch (fallbackErr: Exception) {
            suppressNextBubbleOnStop = false
            android.util.Log.e("LoreweftAndroid", "Chooser fallback failed for URL: $url", fallbackErr)
          }
        }
      }
    }

    private fun isInsideCanonicalRoot(targetCanon: String, rootCanon: String): Boolean {
      return targetCanon == rootCanon || targetCanon.startsWith(rootCanon + File.separator)
    }

    private fun openLocalFileInternal(absPath: String, explicitMime: String): Boolean {
      return try {
        val file = File(absPath)
        if (!file.exists()) return false
        val shareableFile = try {
          val filesCanon = filesDir.canonicalPath
          val cacheCanon = cacheDir.canonicalPath
          val targetCanon = file.canonicalPath
          if (isInsideCanonicalRoot(targetCanon, filesCanon) || isInsideCanonicalRoot(targetCanon, cacheCanon)) {
            file
          } else {
            val copy = File(cacheDir, file.name)
            file.copyTo(copy, overwrite = true)
            copy
          }
        } catch (_: Exception) {
          val copy = File(cacheDir, file.name)
          file.copyTo(copy, overwrite = true)
          copy
        }
        val uri = FileProvider.getUriForFile(this@MainActivity, "${packageName}.fileprovider", shareableFile)
        val ext = shareableFile.extension.lowercase()
        val inferred = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "*/*"
        val mime = explicitMime.trim().takeIf { it.isNotEmpty() && it != "*/*" } ?: inferred
        val intent = Intent(Intent.ACTION_VIEW).apply {
          setDataAndType(uri, mime)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        if (intent.resolveActivity(packageManager) == null) {
          return false
        }
        runOnUiThread {
          try {
            suppressNextBubble()
            startActivity(Intent.createChooser(intent, shareableFile.name))
          } catch (err: Exception) {
            suppressNextBubbleOnStop = false
            android.util.Log.e("LoreweftAndroid", "Failed to open local file: $absPath", err)
          }
        }
        true
      } catch (err: Exception) {
        android.util.Log.e("LoreweftAndroid", "openLocalFile error: $absPath", err)
        false
      }
    }

    @JavascriptInterface
    fun openLocalFile(absPath: String): Boolean {
      return openLocalFileInternal(absPath, "")
    }

    @JavascriptInterface
    fun openLocalFileWithMime(absPath: String, mimeType: String): Boolean {
      return openLocalFileInternal(absPath, mimeType)
    }

    @JavascriptInterface
    fun exportTextFile(fileName: String, content: String): Boolean {
      return try {
        val cleaned = fileName.trim().ifEmpty { "tessera-atlas-export.json" }
          .replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val safeName = if (cleaned.startsWith(".")) "export_$cleaned" else cleaned
        val exportDir = File(cacheDir, "exports").apply { mkdirs() }
        val outFile = File(exportDir, safeName)
        outFile.writeText(content, Charsets.UTF_8)
        val uri = FileProvider.getUriForFile(this@MainActivity, "${packageName}.fileprovider", outFile)
        val mime = if (safeName.endsWith(".json", ignoreCase = true)) "application/json" else "application/octet-stream"
        runOnUiThread {
          try {
            suppressNextBubble()
            val sendIntent = Intent(Intent.ACTION_SEND).apply {
              type = mime
              putExtra(Intent.EXTRA_STREAM, uri)
              putExtra(Intent.EXTRA_SUBJECT, safeName)
              addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            startActivity(Intent.createChooser(sendIntent, "Export $safeName").apply {
              addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            })
          } catch (err: Exception) {
            android.util.Log.e("LoreweftAndroid", "exportTextFile chooser error: $safeName", err)
          }
        }
        true
      } catch (err: Exception) {
        android.util.Log.e("LoreweftAndroid", "exportTextFile error: $fileName", err)
        false
      }
    }

    @JavascriptInterface
    fun mirrorAutoBackup(fileName: String, content: String): Boolean {
      return AndroidBackupMirror.writeBackup(this@MainActivity, fileName, content)
    }

    @JavascriptInterface
    fun copyText(text: String) {
      runOnUiThread {
        try {
          val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
          cm.setPrimaryClip(ClipData.newPlainText("Tessera Atlas", text))
        } catch (_: Exception) {
        }
      }
    }

    @JavascriptInterface
    fun getClampedFontScale(): Float {
      return lastClampedFontScale
    }

    @JavascriptInterface
    fun hapticTick(kind: String) {
      runOnUiThread {
        val target = attachedWebView ?: window.decorView
        val code = when (kind) {
          "confirm" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            HapticFeedbackConstants.CONFIRM
          } else {
            HapticFeedbackConstants.CONTEXT_CLICK
          }
          "context" -> HapticFeedbackConstants.CONTEXT_CLICK
          else -> HapticFeedbackConstants.CLOCK_TICK
        }
        target.performHapticFeedback(code)
      }
    }

    @JavascriptInterface
    fun moveToBack() {
      runOnUiThread {
        moveTaskToBack(true)
      }
    }

    @JavascriptInterface
    fun isNetworkOnline(): Boolean {
      val obj = computeNetworkStatusJson()
      return obj.optBoolean("online", false) && obj.optBoolean("validated", false)
    }

    @JavascriptInterface
    fun setCanHandleBack(canHandle: Boolean) {
      runOnUiThread {
        if (::backPressedCallback.isInitialized) {
          backPressedCallback.isEnabled = canHandle
        }
      }
    }

    @JavascriptInterface
    fun copyContentUriToCacheJson(uriStr: String): String? {
      if (!uriStr.startsWith("content://")) return null
      return try {
        val uri = Uri.parse(uriStr)
        val mime = contentResolver.getType(uri) ?: "application/octet-stream"
        var displayName: String? = null
        contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
          if (cursor.moveToFirst()) {
            val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            if (idx >= 0) displayName = cursor.getString(idx)
          }
        }
        val rawName = displayName?.trim()?.takeIf { it.isNotEmpty() } ?: run {
          val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
          if (!ext.isNullOrBlank()) "attachment.$ext" else "attachment.bin"
        }
        val safeName = rawName.replace(Regex("[^a-zA-Z0-9._\\- ]"), "_")
        val importsDir = File(cacheDir, "imports").apply { mkdirs() }
        val tempFile = File(importsDir, "${UUID.randomUUID()}_$safeName")
        contentResolver.openInputStream(uri)?.use { input ->
          FileOutputStream(tempFile).use { output ->
            input.copyTo(output)
          }
        } ?: return null
        JSONObject()
          .put("path", tempFile.absolutePath)
          .put("fileName", safeName)
          .put("mimeType", mime)
          .toString()
      } catch (err: Exception) {
        android.util.Log.e("LoreweftAndroid", "copyContentUriToCacheJson failed: $uriStr", err)
        null
      }
    }

    @JavascriptInterface
    fun deleteCachedImportFile(absPath: String): Boolean {
      return try {
        val importsCanon = File(cacheDir, "imports").canonicalPath
        val target = File(absPath)
        val targetCanon = target.canonicalPath
        if (targetCanon.startsWith(importsCanon + File.separator) && target.exists()) {
          target.delete()
        } else {
          false
        }
      } catch (_: Exception) {
        false
      }
    }
  }

  inner class TesseraAndroidBridge {
    @JavascriptInterface
    fun consumePendingNotificationTap(): Boolean {
      val wasPending = pendingNotificationTap
      pendingNotificationTap = false
      return wasPending
    }

    @JavascriptInterface
    fun consumePendingFocusAction(): String? {
      val prefs = getSharedPreferences(TesseraFocusService.TIMER_STATE_PREFS, Context.MODE_PRIVATE)
      val action = prefs.getString("pending_native_control_action", null)
      if (!action.isNullOrEmpty()) {
        prefs.edit().remove("pending_native_control_action").apply()
      }
      return action
    }

    @JavascriptInterface
    fun consumePendingFocusActionsJson(): String? {
      val prefs = getSharedPreferences(TesseraFocusService.TIMER_STATE_PREFS, Context.MODE_PRIVATE)
      val rawList = prefs.getString("pending_native_control_actions", null)
      val legacyAction = prefs.getString("pending_native_control_action", null)
      if (rawList.isNullOrEmpty() && legacyAction.isNullOrEmpty()) {
        return null
      }
      prefs.edit()
        .remove("pending_native_control_actions")
        .remove("pending_native_control_action")
        .apply()
      if (!rawList.isNullOrEmpty()) {
        return rawList
      }
      return JSONArray().put(JSONObject().put("action", legacyAction)).toString()
    }

    @JavascriptInterface
    fun updateFocusNotification(
      running: Boolean,
      taskTitle: String?,
      endsAtEpochMs: Double,
      remainingSec: Int,
      alarmDurationSec: Int,
      alarmVolume: Int,
      alarmPreset: String?,
      overtimeNudge15m: Boolean,
      isOvertime: Boolean,
      overtimeSec: Int
    ): Boolean {
      val svc = Intent(this@MainActivity, TesseraFocusService::class.java).apply {
        action = TesseraFocusService.ACTION_UPDATE
        putExtra(TesseraFocusService.EXTRA_RUNNING, running)
        putExtra(TesseraFocusService.EXTRA_TITLE, taskTitle ?: "Deep Focus")
        putExtra(TesseraFocusService.EXTRA_ENDS_AT, endsAtEpochMs.toLong())
        putExtra(TesseraFocusService.EXTRA_REMAINING_SEC, remainingSec)
        putExtra(TesseraFocusService.EXTRA_ALARM_DURATION_SEC, alarmDurationSec)
        putExtra(TesseraFocusService.EXTRA_ALARM_VOLUME, alarmVolume)
        putExtra(TesseraFocusService.EXTRA_ALARM_PRESET, alarmPreset ?: "chime")
        putExtra(TesseraFocusService.EXTRA_OVERTIME_NUDGE, overtimeNudge15m)
        putExtra(TesseraFocusService.EXTRA_IS_OVERTIME, isOvertime)
        putExtra(TesseraFocusService.EXTRA_OVERTIME_SEC, overtimeSec)
      }
      return try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          ContextCompat.startForegroundService(this@MainActivity, svc)
        } else {
          startService(svc)
        }
        true
      } catch (_: Exception) {
        false
      }
    }

    @JavascriptInterface
    fun mirrorAutoBackup(fileName: String, content: String): Boolean {
      return AndroidBackupMirror.writeBackup(this@MainActivity, fileName, content)
    }

    @JavascriptInterface
    fun clearFocusNotification() {
      val svc = Intent(this@MainActivity, TesseraFocusService::class.java).apply {
        action = TesseraFocusService.ACTION_STOP
      }
      try {
        startService(svc)
      } catch (_: Exception) {
      }
      FocusAlarmScheduler.cancelCompletionAlarm(this@MainActivity)
      FocusAlarmScheduler.cancelOvertimeNudge(this@MainActivity)
      TesseraFocusService.clearPersistedTimerState(this@MainActivity)
    }

    @JavascriptInterface
    fun dismissFocusAlarm() {
      if (!FocusServiceLogic.shouldDispatchDismissAlarm(TesseraFocusService.isAlarmRinging())) {
        if (TesseraFocusService.isTimerActive()) {
          val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
          nm?.cancel(FocusNotificationFactory.COMPLETION_NOTIFICATION_ID)
        }
        return
      }
      val svc = Intent(this@MainActivity, TesseraFocusService::class.java).apply {
        action = TesseraFocusService.ACTION_DISMISS_ALARM
      }
      try {
        startService(svc)
      } catch (_: IllegalStateException) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          svc.putExtra(TesseraFocusService.EXTRA_STARTED_AS_FOREGROUND, true)
          try {
            ContextCompat.startForegroundService(this@MainActivity, svc)
          } catch (_: Exception) {
          }
        }
      } catch (_: Exception) {
      }
    }

    @JavascriptInterface
    fun previewFocusAlarm(volume: Int, preset: String?, singleShot: Boolean): Boolean {
      val clamped = FocusAlarmAudio.clampVolumePercent(volume)
      if (TesseraFocusService.isCompletionAlarmRinging()) {
        return false
      }
      val svc = Intent(this@MainActivity, TesseraFocusService::class.java).apply {
        action = TesseraFocusService.ACTION_PREVIEW_ALARM
        putExtra(TesseraFocusService.EXTRA_ALARM_VOLUME, clamped)
        putExtra(TesseraFocusService.EXTRA_ALARM_PRESET, preset ?: "chime")
        putExtra(TesseraFocusService.EXTRA_SINGLE_SHOT, singleShot)
      }
      return try {
        startService(svc)
        clamped > 0
      } catch (_: Exception) {
        false
      }
    }

    @JavascriptInterface
    fun stopPreviewAlarm() {
      val svc = Intent(this@MainActivity, TesseraFocusService::class.java).apply {
        action = TesseraFocusService.ACTION_STOP_PREVIEW_ALARM
      }
      try {
        startService(svc)
      } catch (_: Exception) {
      }
    }

    @JavascriptInterface
    fun saveCustomAlarmAudio(dataUrl: String?): Boolean {
      return FocusAlarmAudio.saveCustomAudioDataUrl(this@MainActivity, dataUrl)
    }

    @JavascriptInterface
    fun isFocusAlarmRingingJson(): String {
      val rem = TesseraFocusService.getCompletionAlarmRemainingSec()
      val ringing = rem > 0 && TesseraFocusService.isCompletionAlarmRinging()
      return JSONObject()
        .put("ringing", ringing)
        .put("remainingSec", if (ringing) rem else 0)
        .toString()
    }

    @JavascriptInterface
    fun scheduleBreakAlarm(endsAtEpochMs: Double, label: String?, alarmVolume: Int, alarmPreset: String?) {
      val svc = Intent(this@MainActivity, TesseraFocusService::class.java).apply {
        action = TesseraFocusService.ACTION_SCHEDULE_BREAK
        putExtra(TesseraFocusService.EXTRA_ENDS_AT, endsAtEpochMs.toLong())
        putExtra(TesseraFocusService.EXTRA_TITLE, label ?: "Recharge Break")
        putExtra(TesseraFocusService.EXTRA_ALARM_VOLUME, FocusAlarmAudio.clampVolumePercent(alarmVolume))
        putExtra(TesseraFocusService.EXTRA_ALARM_PRESET, alarmPreset ?: "chime")
      }
      try {
        startService(svc)
      } catch (_: Exception) {
      }
    }

    @JavascriptInterface
    fun cancelBreakAlarm() {
      FocusAlarmScheduler.cancelBreakAlarm(this@MainActivity)
      if (TesseraFocusService.isTimerActive() || TesseraFocusService.isAlarmRinging()) {
        val svc = Intent(this@MainActivity, TesseraFocusService::class.java).apply {
          action = TesseraFocusService.ACTION_CANCEL_BREAK
        }
        try {
          startService(svc)
        } catch (_: Exception) {
        }
      }
    }

    @JavascriptInterface
    fun updateAlarmVolume(volume: Int) {
      if (!TesseraFocusService.isAlarmRinging()) return
      val svc = Intent(this@MainActivity, TesseraFocusService::class.java).apply {
        action = TesseraFocusService.ACTION_UPDATE_ALARM_VOLUME
        putExtra(TesseraFocusService.EXTRA_ALARM_VOLUME, FocusAlarmAudio.clampVolumePercent(volume))
      }
      try {
        startService(svc)
      } catch (_: Exception) {
      }
    }

    @JavascriptInterface
    fun hasNotificationPermission(): Boolean {
      return Build.VERSION.SDK_INT < 33 ||
        checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
    }

    @JavascriptInterface
    fun requestNotificationPermission() {
      runOnUiThread {
        if (Build.VERSION.SDK_INT < 33) return@runOnUiThread
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
          return@runOnUiThread
        }
        val prefs = getSharedPreferences(prefsName, Context.MODE_PRIVATE)
        val previouslyPrompted = prefs.getBoolean(keyNotifPrompted, false)
        val shouldShowRationale = ActivityCompat.shouldShowRequestPermissionRationale(
          this@MainActivity,
          Manifest.permission.POST_NOTIFICATIONS
        )
        if (previouslyPrompted && !shouldShowRationale) {
          openNotificationSettingsFallback()
          return@runOnUiThread
        }
        prefs.edit().putBoolean(keyNotifPrompted, true).apply()
        ActivityCompat.requestPermissions(
          this@MainActivity,
          arrayOf(Manifest.permission.POST_NOTIFICATIONS),
          reqPostNotifications
        )
      }
    }

    @JavascriptInterface
    fun hasExactAlarmPermission(): Boolean {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
      val am = getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return false
      return am.canScheduleExactAlarms()
    }

    @JavascriptInterface
    fun requestExactAlarmPermission() {
      runOnUiThread {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return@runOnUiThread
        val am = getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return@runOnUiThread
        if (!am.canScheduleExactAlarms()) {
          suppressNextBubble()
          try {
            val intent = Intent(
              Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
              Uri.parse("package:$packageName")
            ).apply {
              addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
          } catch (_: Exception) {
            suppressNextBubbleOnStop = false
          }
        }
      }
    }

    @JavascriptInterface
    fun hasOverlayPermission(): Boolean {
      return Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this@MainActivity)
    }

    @JavascriptInterface
    fun requestOverlayPermission() {
      runOnUiThread {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this@MainActivity)) {
          suppressNextBubble()
          try {
            val intent = Intent(
              Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
              Uri.parse("package:$packageName")
            ).apply {
              addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
          } catch (_: Exception) {
            try {
              val generic = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
              }
              startActivity(generic)
            } catch (_: Exception) {
              try {
                val appDetails = Intent(
                  Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                  Uri.parse("package:$packageName")
                ).apply {
                  addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(appDetails)
              } catch (_: Exception) {
                suppressNextBubbleOnStop = false
              }
            }
          }
        }
      }
    }

    @JavascriptInterface
    fun openAppDetailsSettings() {
      runOnUiThread {
        suppressNextBubble()
        try {
          val intent = Intent(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.parse("package:$packageName")
          ).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
          startActivity(intent)
        } catch (_: Exception) {
          suppressNextBubbleOnStop = false
        }
      }
    }

    @JavascriptInterface
    fun isIgnoringBatteryOptimizations(): Boolean {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
      val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return false
      return pm.isIgnoringBatteryOptimizations(packageName)
    }

    @JavascriptInterface
    fun requestIgnoreBatteryOptimizations() {
      runOnUiThread {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return@runOnUiThread
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return@runOnUiThread
        if (!pm.isIgnoringBatteryOptimizations(packageName)) {
          suppressNextBubble()
          try {
            @SuppressLint("BatteryLife")
            val intent = Intent(
              Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
              Uri.parse("package:$packageName")
            ).apply {
              addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
          } catch (_: Exception) {
            try {
              val fallback = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
              }
              startActivity(fallback)
            } catch (_: Exception) {
              suppressNextBubbleOnStop = false
            }
          }
        }
      }
    }

    @JavascriptInterface
    fun isFloatingBubbleEnabled(): Boolean {
      return TesseraFocusService.isFloatingBubbleEnabled(this@MainActivity)
    }

    @JavascriptInterface
    fun setFloatingBubbleEnabled(enabled: Boolean) {
      TesseraFocusService.setFloatingBubbleEnabled(this@MainActivity, enabled)
      if (!enabled && TesseraFocusService.isTimerActive()) {
        val hide = Intent(this@MainActivity, TesseraFocusService::class.java).apply {
          action = TesseraFocusService.ACTION_HIDE_BUBBLE
        }
        try {
          startService(hide)
        } catch (_: Exception) {
        }
      }
    }
  }
}
