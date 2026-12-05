package com.tessera.atlas

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import java.io.File

class MainActivity : TauriActivity() {
  private val prefsName = "loreweft_ui_prefs"
  private val keyIsLight = "is_light_theme"
  private val keyBgHex = "theme_bg_hex"
  private var attachedWebView: WebView? = null
  private var lastClampedFontScale: Float = 1.0f

  override fun onCreate(savedInstanceState: Bundle?) {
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
    val savedLight = prefs.getBoolean(keyIsLight, false)
    val savedBg = prefs.getString(keyBgHex, "#1B1816") ?: "#1B1816"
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
        WindowInsetsCompat.CONSUMED
      }
      ViewCompat.requestApplyInsets(content)
    }

    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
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
    })

    content?.post { attachJsBridge(content) }
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    configureWebView(webView)
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    val nextScale = computeClampedFontScale(newConfig)
    if (nextScale != lastClampedFontScale) {
      lastClampedFontScale = nextScale
      attachedWebView?.post {
        attachedWebView?.evaluateJavascript(
          "window.__loreweftOnOsFontScale && window.__loreweftOnOsFontScale($nextScale)",
          null
        )
      }
    }
  }

  override fun onPause() {
    super.onPause()
    flushPendingWebWrites()
  }

  override fun onStop() {
    super.onStop()
    flushPendingWebWrites()
  }

  private fun flushPendingWebWrites() {
    attachedWebView?.post {
      attachedWebView?.evaluateJavascript(
        "window.__loreweftFlushPendingWrites && window.__loreweftFlushPendingWrites()",
        null
      )
    }
  }

  private fun computeClampedFontScale(config: Configuration): Float {
    return config.fontScale.coerceIn(0.85f, 1.35f)
  }

  private fun configureWebView(webView: WebView) {
    if (attachedWebView === webView) return
    attachedWebView = webView
    // Lock WebView textZoom to 100 so Android 14+ non-linear sp scaling never double-multiplies CSS sizes.
    webView.settings.textZoom = 100
    webView.addJavascriptInterface(AndroidBridge(), "LoreweftAndroid")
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
      if (isLight) Color.parseColor("#FAF9F7") else Color.parseColor("#1B1816")
    }

    val decor = window.decorView
    decor.setBackgroundColor(parsedColor)
    findViewById<View>(android.R.id.content)?.setBackgroundColor(parsedColor)

    val controller = WindowCompat.getInsetsController(window, decor)
    controller.isAppearanceLightStatusBars = isLight
    controller.isAppearanceLightNavigationBars = isLight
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
          startActivity(intent)
        } catch (err: Exception) {
          android.util.Log.e("LoreweftAndroid", "Failed to open external URL: $url", err)
          try {
            val uri = Uri.parse(url)
            if (uri.scheme?.lowercase() in setOf("https", "http", "mailto")) {
              startActivity(Intent.createChooser(Intent(Intent.ACTION_VIEW, uri), "Open in browser"))
            }
          } catch (fallbackErr: Exception) {
            android.util.Log.e("LoreweftAndroid", "Chooser fallback failed for URL: $url", fallbackErr)
          }
        }
      }
    }

    @JavascriptInterface
    fun openLocalFile(absPath: String): Boolean {
      return try {
        val file = File(absPath)
        if (!file.exists()) return false
        val shareableFile = try {
          val filesCanon = filesDir.canonicalPath
          val cacheCanon = cacheDir.canonicalPath
          val targetCanon = file.canonicalPath
          if (targetCanon.startsWith(filesCanon) || targetCanon.startsWith(cacheCanon)) {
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
        val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "*/*"
        val intent = Intent(Intent.ACTION_VIEW).apply {
          setDataAndType(uri, mime)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        runOnUiThread {
          try {
            startActivity(Intent.createChooser(intent, shareableFile.name))
          } catch (err: Exception) {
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
  }
}
