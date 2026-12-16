import {
  checkAndroidNotificationPermission,
  checkAndroidOverlayPermission,
  isAndroidFloatingBubbleEnabled,
  isAndroidNative,
  requestAndroidNotificationPermission,
  requestAndroidOverlayPermission
} from "../services/storage";

/** On Android, asks (once each) for notification and overlay permissions the first time focus starts. */
export function promptAndroidFocusPermissions(showToast: (message: string) => void): void {
  if (isAndroidNative()) {
    let notifPrompted = false;
    let overlayPrompted = false;
    try {
      notifPrompted = localStorage.getItem("tessera_android_notif_perm_prompted_v1") === "1";
      overlayPrompted = localStorage.getItem("tessera_android_overlay_perm_prompted_v1") === "1";
    } catch {
      notifPrompted = true;
      overlayPrompted = true;
    }
    void checkAndroidNotificationPermission().then((notificationsGranted) => {
      if (!notificationsGranted) {
        if (!notifPrompted) {
          try {
            localStorage.setItem("tessera_android_notif_perm_prompted_v1", "1");
          } catch {
            // Ignore storage write errors
          }
          showToast("Allow Focus Notifications to receive timer completion alerts");
          void requestAndroidNotificationPermission();
        }
        return;
      }
      if (!isAndroidFloatingBubbleEnabled()) return;
      if (overlayPrompted) return;
      void checkAndroidOverlayPermission().then((overlayGranted) => {
        if (!overlayGranted) {
          try {
            localStorage.setItem("tessera_android_overlay_perm_prompted_v1", "1");
          } catch {
            // Ignore storage write errors
          }
          showToast("Enable 'Display over other apps' for the floating timer bubble");
          void requestAndroidOverlayPermission();
        }
      });
    });
  }
}
