package com.tessera.atlas

import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore

/**
 * Mirrors local-first JSON backups into `/sdcard/Documents/TesseraAtlas/` on Android 10+
 * via MediaStore without requiring storage permissions, so unsynced data survives uninstall.
 */
object AndroidBackupMirror {
  private const val PREFS_NAME = "tessera_autobackup_uris"
  private const val RELATIVE_DIR = "Documents/TesseraAtlas"

  @Synchronized
  fun writeBackup(context: Context, fileName: String, content: String): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
    val safeName = fileName.trim().ifEmpty { "tessera-atlas-autobackup.json" }
      .replace(Regex("[^a-zA-Z0-9._-]"), "_")
      .let { if (it.startsWith(".")) "backup_$it" else it }
    if (content.isBlank()) return false

    return try {
      val resolver = context.contentResolver
      val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val savedUriStr = prefs.getString(safeName, null)
      val bytes = content.toByteArray(Charsets.UTF_8)

      if (!savedUriStr.isNullOrBlank()) {
        try {
          val existingUri = Uri.parse(savedUriStr)
          resolver.openOutputStream(existingUri, "wt")?.use { out ->
            out.write(bytes)
            out.flush()
            return true
          }
        } catch (_: Exception) {
          prefs.edit().remove(safeName).apply()
        }
      }

      val collection = MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
      val existingRowUri = findExistingMediaRow(resolver, collection, safeName)
      if (existingRowUri != null) {
        try {
          resolver.openOutputStream(existingRowUri, "wt")?.use { out ->
            out.write(bytes)
            out.flush()
            prefs.edit().putString(safeName, existingRowUri.toString()).apply()
            return true
          }
        } catch (_: SecurityException) {
          // Row owned by previous UID after reinstall; fall through to MediaStore insert
        } catch (_: Exception) {
        }
      }

      val values = ContentValues().apply {
        put(MediaStore.MediaColumns.DISPLAY_NAME, safeName)
        put(MediaStore.MediaColumns.MIME_TYPE, "application/json")
        put(MediaStore.MediaColumns.RELATIVE_PATH, RELATIVE_DIR)
        put(MediaStore.MediaColumns.IS_PENDING, 1)
      }
      val inserted = resolver.insert(collection, values) ?: return false
      try {
        resolver.openOutputStream(inserted, "wt")?.use { out ->
          out.write(bytes)
          out.flush()
        } ?: run {
          resolver.delete(inserted, null, null)
          return false
        }
        val clearPending = ContentValues().apply {
          put(MediaStore.MediaColumns.IS_PENDING, 0)
        }
        resolver.update(inserted, clearPending, null, null)
        prefs.edit().putString(safeName, inserted.toString()).apply()
        true
      } catch (err: Exception) {
        try {
          resolver.delete(inserted, null, null)
        } catch (_: Exception) {
        }
        throw err
      }
    } catch (err: Exception) {
      android.util.Log.w("AndroidBackupMirror", "Failed to mirror $safeName: ${err.message}")
      false
    }
  }

  private fun findExistingMediaRow(
    resolver: android.content.ContentResolver,
    collection: Uri,
    safeName: String
  ): Uri? {
    val projection = arrayOf(MediaStore.MediaColumns._ID)
    val selection =
      "${MediaStore.MediaColumns.DISPLAY_NAME} = ? AND (${MediaStore.MediaColumns.RELATIVE_PATH} = ? OR ${MediaStore.MediaColumns.RELATIVE_PATH} = ?)"
    val args = arrayOf(safeName, "$RELATIVE_DIR/", RELATIVE_DIR)
    resolver.query(collection, projection, selection, args, "${MediaStore.MediaColumns.DATE_MODIFIED} DESC")?.use { cursor ->
      if (cursor.moveToFirst()) {
        val idCol = cursor.getColumnIndex(MediaStore.MediaColumns._ID)
        if (idCol >= 0) {
          val id = cursor.getLong(idCol)
          return ContentUris.withAppendedId(collection, id)
        }
      }
    }
    return null
  }
}
