import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_MEDIA_SETTINGS,
  normalizeMediaSettings,
  sanitizeMediaFolderName,
  sanitizeSnapshot
} from "@tessera/core";
import {
  captureNativeMedia,
  openAndroidLocalMedia,
  resolveNativeMediaSrc,
  syncAndroidMediaStorage
} from "../src/services/nativeBridge.ts";

function withMockWindow(mockWindow: Record<string, unknown> | undefined, fn: () => Promise<void> | void) {
  const prev = (globalThis as { window?: unknown }).window;
  if (mockWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = mockWindow;
  }
  const restore = () => {
    if (prev === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prev;
    }
  };
  try {
    const out = fn();
    if (out && typeof (out as Promise<void>).then === "function") {
      return (out as Promise<void>).finally(restore);
    }
    restore();
    return out;
  } catch (err) {
    restore();
    throw err;
  }
}

test("sanitizeMediaFolderName strips unsafe characters and falls back cleanly", () => {
  assert.equal(sanitizeMediaFolderName("  ../My Vault!@# 2026  "), "MyVault2026");
  assert.equal(sanitizeMediaFolderName("Tessera_Notes-Media"), "Tessera_Notes-Media");
  assert.equal(sanitizeMediaFolderName("   ///   "), DEFAULT_MEDIA_SETTINGS.storageFolderName);
  assert.equal(sanitizeMediaFolderName(null), DEFAULT_MEDIA_SETTINGS.storageFolderName);
  assert.equal(sanitizeMediaFolderName("a".repeat(80)).length, 48);
});

test("normalizeMediaSettings applies gallery-hidden private vault defaults", () => {
  assert.deepEqual(normalizeMediaSettings(undefined), DEFAULT_MEDIA_SETTINGS);
  assert.deepEqual(
    normalizeMediaSettings({
      enableCameraCapture: false,
      useDedicatedStorage: false,
      storageFolderName: "Work/Vault",
      hideFromGallery: false
    }),
    {
      enableCameraCapture: false,
      useDedicatedStorage: false,
      storageFolderName: "WorkVault",
      hideFromGallery: false
    }
  );
});

test("resolveNativeMediaSrc uses Capacitor.convertFileSrc or _capacitor_file_ fallback", () => {
  assert.equal(resolveNativeMediaSrc("/data/user/0/file.jpg"), null);

  withMockWindow(
    {
      Capacitor: {
        isNativePlatform: () => true,
        convertFileSrc: (path: string) => `https://localhost/_capacitor_file_${path}`
      }
    },
    () => {
      assert.equal(
        resolveNativeMediaSrc("/storage/emulated/0/Android/data/com.tessera.flow/files/TesseraMedia/IMG_1.jpg"),
        "https://localhost/_capacitor_file_/storage/emulated/0/Android/data/com.tessera.flow/files/TesseraMedia/IMG_1.jpg"
      );
    }
  );

  withMockWindow(
    {
      Capacitor: {
        isNativePlatform: () => true
      }
    },
    () => {
      assert.equal(
        resolveNativeMediaSrc("/storage/emulated/0/TesseraMedia/clip 1.mp4"),
        "https://localhost/_capacitor_file_/storage/emulated/0/TesseraMedia/clip%201.mp4"
      );
    }
  );
});

test("captureNativeMedia and syncAndroidMediaStorage forward normalized settings to plugin", async () => {
  const calls: Array<{ method: string; args: unknown }> = [];
  await withMockWindow(
    {
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: {
          TesseraNative: {
            captureMedia: async (args: unknown) => {
              calls.push({ method: "captureMedia", args });
              return {
                cancelled: false,
                name: "IMG_20261204_130000_abcd.jpg",
                size: 2048,
                type: "image/jpeg",
                localPath: "/sdcard/Android/data/com.tessera.flow/files/CustomVault/IMG_20261204_130000_abcd.jpg",
                thumbnailDataUrl: "data:image/jpeg;base64,abc",
                source: "photo"
              };
            },
            syncMediaStorageSettings: async (args: unknown) => {
              calls.push({ method: "syncMediaStorageSettings", args });
              return {
                path: "/sdcard/Android/data/com.tessera.flow/files/CustomVault",
                displayPath: "Android/data/com.tessera.flow/files/CustomVault",
                folderName: "CustomVault",
                hideFromGallery: true,
                noMediaPresent: true,
                fileCount: 1,
                totalBytes: 2048
              };
            }
          }
        }
      }
    },
    async () => {
      const capRes = await captureNativeMedia("photo", {
        storageFolderName: "../CustomVault!",
        hideFromGallery: true,
        useDedicatedStorage: true
      });
      assert.equal(capRes.cancelled, false);
      assert.equal(capRes.source, "photo");

      const syncRes = await syncAndroidMediaStorage({
        storageFolderName: "../CustomVault!",
        hideFromGallery: true
      });
      assert.equal(syncRes?.noMediaPresent, true);
      assert.deepEqual(calls, [
        {
          method: "captureMedia",
          args: {
            mode: "photo",
            folderName: "CustomVault",
            hideFromGallery: true,
            useDedicatedStorage: true
          }
        },
        {
          method: "syncMediaStorageSettings",
          args: {
            folderName: "CustomVault",
            hideFromGallery: true
          }
        }
      ]);
    }
  );
});

test("sanitizeSnapshot preserves localPath, source, and thumbnailDataUrl on attachments", () => {
  const now = Date.now();
  const sanitized = sanitizeSnapshot(
    {
      schemaVersion: 1,
      workspaces: [{ id: "ws1", name: "Work", icon: "W", colorHex: "#000", isDefault: true, sortOrder: 0, createdAt: now, updatedAt: now }],
      clusters: [],
      tethers: [],
      sessions: [],
      whiteboards: [],
      updatedAt: now,
      items: [
        {
          id: "it1",
          key: "TES-1",
          workspaceId: "ws1",
          clusterId: null,
          type: "note",
          title: "Media note",
          body: "",
          tags: [],
          vitality: "spark",
          status: "todo",
          priority: "medium",
          estimatedMin: 25,
          loggedMin: 0,
          accent: "default",
          x: 0,
          y: 0,
          createdAt: now,
          updatedAt: now,
          attachments: [
            {
              id: "att1",
              name: "VID_20261204.mp4",
              size: 409600,
              type: "video/mp4",
              dataUrl: null,
              localPath: "/sdcard/Android/data/com.tessera.flow/files/TesseraMedia/VID_20261204.mp4",
              source: "video",
              thumbnailDataUrl: "data:image/jpeg;base64,thumb"
            }
          ]
        }
      ]
    },
    now
  );

  assert.equal(sanitized.items[0]?.attachments?.[0]?.localPath, "/sdcard/Android/data/com.tessera.flow/files/TesseraMedia/VID_20261204.mp4");
  assert.equal(sanitized.items[0]?.attachments?.[0]?.source, "video");
  assert.equal(sanitized.items[0]?.attachments?.[0]?.thumbnailDataUrl, "data:image/jpeg;base64,thumb");
});

test("Tauri Android bridge resolves tessera-media URI, syncs media storage info, and opens local files with mime", async () => {
  const invokes: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
  const opened: Array<{ path: string; mime: string }> = [];
  const samplePath = "/data/user/0/com.tessera.atlas/files/tessera-atlas/media/TesseraMedia/photo_1.jpg";

  await withMockWindow(
    {
      __TAURI_INTERNALS__: {
        invoke: async (cmd: string, args?: Record<string, unknown>) => {
          invokes.push({ cmd, args });
          if (cmd === "tessera_media_storage_info") {
            return {
              path: "/data/user/0/com.tessera.atlas/files/tessera-atlas/media/TesseraMedia",
              displayPath: "tessera-atlas/media/TesseraMedia",
              folderName: "TesseraMedia",
              hideFromGallery: true,
              noMediaPresent: true,
              fileCount: 2,
              totalBytes: 4096
            };
          }
          return null;
        }
      },
      TesseraAndroid: {},
      LoreweftAndroid: {
        openLocalFileWithMime: (absPath: string, mimeType: string) => {
          opened.push({ path: absPath, mime: mimeType });
          return true;
        }
      }
    },
    async () => {
      const resolved = resolveNativeMediaSrc(samplePath);
      assert.ok(resolved);
      assert.ok(
        resolved.startsWith("http://tessera-media.localhost/media?path=") ||
          resolved.startsWith("tessera-media://localhost/media?path=")
      );
      assert.ok(resolved.includes(encodeURIComponent(samplePath)));

      const info = await syncAndroidMediaStorage({
        storageFolderName: "TesseraMedia",
        hideFromGallery: true
      });
      assert.equal(info?.displayPath, "tessera-atlas/media/TesseraMedia");
      assert.equal(info?.fileCount, 2);
      assert.equal(invokes[0]?.cmd, "tessera_media_storage_info");

      await openAndroidLocalMedia(samplePath, "image/jpeg");
      assert.deepEqual(opened, [{ path: samplePath, mime: "image/jpeg" }]);
    }
  );
});
