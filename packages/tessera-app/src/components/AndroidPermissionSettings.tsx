import { useEffect, useState, type CSSProperties } from "react";
import { CheckCircle2, ShieldAlert, Smartphone } from "lucide-react";
import {
  isAndroidFloatingBubbleEnabled,
  requestAndroidBatteryOptimizationExemption,
  requestAndroidExactAlarmPermission,
  requestAndroidNotificationPermission,
  requestAndroidOverlayPermission,
  setAndroidFloatingBubbleEnabled
} from "../services/storage";

interface AndroidPermissionSettingsProps {
  android: boolean;
  overlayGranted: boolean | null;
  notifGranted: boolean | null;
  exactAlarmGranted: boolean | null;
  batteryExemptGranted?: boolean | null;
  refreshAndroidPermissions: () => Promise<void>;
}

const cardStyle: CSSProperties = {
  background: "var(--surface-card)",
  border: "1px solid var(--border-subtle)",
  borderRadius: 16,
  padding: 18,
  display: "flex",
  flexDirection: "column",
  gap: 14,
  boxShadow: "var(--shadow-card)"
};

const rowStyle: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: 12,
  flexWrap: "wrap",
  fontSize: "var(--text-secondary)"
};

export function AndroidPermissionSettings({
  android,
  overlayGranted,
  notifGranted,
  exactAlarmGranted,
  batteryExemptGranted = null,
  refreshAndroidPermissions
}: AndroidPermissionSettingsProps) {
  const [bubbleEnabled, setBubbleEnabled] = useState<boolean>(() => isAndroidFloatingBubbleEnabled());

  useEffect(() => {
    const syncBubble = (e?: Event) => {
      const detail = (e as CustomEvent<{ enabled?: boolean }> | undefined)?.detail;
      setBubbleEnabled(
        typeof detail?.enabled === "boolean" ? detail.enabled : isAndroidFloatingBubbleEnabled()
      );
    };
    const onVisible = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        syncBubble();
      }
    };
    syncBubble();
    window.addEventListener("atlas:bubble-setting-changed", syncBubble);
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("atlas:bubble-setting-changed", syncBubble);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return (
    <div style={cardStyle}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <Smartphone size={17} color="var(--accent-primary)" />
        <h3 style={{ margin: 0, fontSize: "var(--text-title)", lineHeight: 1.25 }}>Android Floating Bubble &amp; Alerts</h3>
      </div>
      {android ? (
        <>
          <div style={rowStyle}>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <span style={{ fontWeight: 600 }}>Floating Notification Bubble</span>
              <span style={{ fontSize: "var(--text-meta)", color: "var(--text-secondary)" }}>
                Show the floating focus pill over other apps while a focus timer is running in the background.
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span
                className="key-badge"
                style={{
                  color: bubbleEnabled ? "var(--crystal)" : "var(--spark)",
                  borderColor: bubbleEnabled ? "var(--crystal)" : "var(--spark)",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4
                }}
              >
                {bubbleEnabled ? <CheckCircle2 size={12} /> : <ShieldAlert size={12} />}
                {bubbleEnabled ? "Enabled" : "Disabled"}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={bubbleEnabled}
                className={bubbleEnabled ? "pill-btn" : "primary-btn"}
                onClick={async () => {
                  const next = !bubbleEnabled;
                  setBubbleEnabled(next);
                  await setAndroidFloatingBubbleEnabled(next);
                }}
              >
                {bubbleEnabled ? "Turn Off" : "Enable Bubble"}
              </button>
            </div>
          </div>
          <div style={rowStyle}>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <span style={{ fontWeight: 600 }}>Floating Bubble (Display over other apps)</span>
              <span style={{ fontSize: "var(--text-meta)", color: "var(--text-secondary)" }}>
                Shows the Shazam-style live timer pill when you exit Tessera Atlas during an active focus session.
              </span>
            </div>
            <PermissionStatus granted={overlayGranted} allowedLabel="Allow Overlay" onRequest={requestAndroidOverlayPermission} onRefresh={refreshAndroidPermissions} />
          </div>
          <div style={rowStyle}>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <span style={{ fontWeight: 600 }}>Focus Notifications (Android 13+)</span>
              <span style={{ fontSize: "var(--text-meta)", color: "var(--text-secondary)" }}>
                Required for the ongoing lockscreen/status-bar countdown and completion alarm.
              </span>
            </div>
            <PermissionStatus granted={notifGranted} allowedLabel="Allow Alerts" onRequest={requestAndroidNotificationPermission} onRefresh={refreshAndroidPermissions} />
          </div>
          <div style={rowStyle}>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <span style={{ fontWeight: 600 }}>Exact Focus Alarms (Android 12+)</span>
              <span style={{ fontSize: "var(--text-meta)", color: "var(--text-secondary)" }}>
                Allows the completion alert to fire on time. Without it, Android may delay the alarm.
              </span>
            </div>
            <PermissionStatus granted={exactAlarmGranted} allowedLabel="Allow Exact Alarm" onRequest={requestAndroidExactAlarmPermission} onRefresh={refreshAndroidPermissions} />
          </div>
          <div style={rowStyle}>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <span style={{ fontWeight: 600 }}>Unrestricted Background (Battery)</span>
              <span style={{ fontSize: "var(--text-meta)", color: "var(--text-secondary)" }}>
                Prevents Android from pausing the timer service, floating bubble, or Drive sync in the background.
              </span>
            </div>
            <PermissionStatus
              granted={batteryExemptGranted}
              allowedLabel="Allow Background"
              onRequest={requestAndroidBatteryOptimizationExemption}
              onRefresh={refreshAndroidPermissions}
            />
          </div>
        </>
      ) : (
        <p style={{ margin: 0, fontSize: "var(--text-meta)", color: "var(--text-secondary)" }}>
          Android overlay &amp; notification permission controls appear here when running inside the Android app.
        </p>
      )}
    </div>
  );
}

function PermissionStatus({
  granted,
  allowedLabel,
  onRequest,
  onRefresh
}: {
  granted: boolean | null;
  allowedLabel: string;
  onRequest: () => Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  const isChecking = granted === null;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <span className="key-badge" style={{
        color: granted ? "var(--crystal)" : isChecking ? "var(--text-muted)" : "var(--spark)",
        borderColor: granted ? "var(--crystal)" : isChecking ? "var(--border-subtle)" : "var(--spark)",
        display: "inline-flex",
        alignItems: "center",
        gap: 4
      }}>
        {granted ? <CheckCircle2 size={12} /> : <ShieldAlert size={12} />}
        {granted ? "Granted" : isChecking ? "Checking…" : "Not Granted"}
      </span>
      <button type="button" className={granted || isChecking ? "pill-btn" : "primary-btn"} onClick={async () => {
        if (granted === false) {
          await onRequest();
        }
        await onRefresh();
      }}>
        {granted || isChecking ? "Recheck" : allowedLabel}
      </button>
    </div>
  );
}
