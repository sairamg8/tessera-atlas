import { CheckCircle2, ShieldAlert, Smartphone } from "lucide-react";

export interface AndroidPermissionSnapshot {
  overlay: boolean | null;
  notif: boolean | null;
  exactAlarm: boolean | null;
  batteryExempt: boolean | null;
}

interface AndroidBubblePermissionsSectionProps {
  bubbleEnabled: boolean;
  onToggleBubbleEnabled: (enabled: boolean) => void;
  androidPerms: AndroidPermissionSnapshot;
  onRefreshPerms: () => void;
}

export function AndroidBubblePermissionsSection({
  bubbleEnabled,
  onToggleBubbleEnabled,
  androidPerms,
  onRefreshPerms,
}: AndroidBubblePermissionsSectionProps) {
  const bridge =
    typeof window !== "undefined"
      ? (window as unknown as {
          TesseraAndroid?: {
            requestOverlayPermission?: () => void;
            openAppDetailsSettings?: () => void;
            requestNotificationPermission?: () => void;
            requestExactAlarmPermission?: () => void;
            requestIgnoreBatteryOptimizations?: () => void;
          };
        }).TesseraAndroid
      : undefined;

  const permissionItems = [
    {
      key: "overlay",
      label: "Floating Bubble (Display over other apps)",
      desc: "Live timer pill when you switch away during an active focus session.",
      granted: androidPerms.overlay,
      actionLabel: "Allow Overlay",
      onRequest: () => bridge?.requestOverlayPermission?.(),
    },
    {
      key: "notif",
      label: "Focus Notifications (Android 13+)",
      desc: "Ongoing status-bar countdown & completion alarm alerts.",
      granted: androidPerms.notif,
      actionLabel: "Allow Alerts",
      onRequest: () => bridge?.requestNotificationPermission?.(),
    },
    {
      key: "exactAlarm",
      label: "Exact Focus Alarms (Android 12+)",
      desc: "Fires timer & break alarms on time even while Doze is active.",
      granted: androidPerms.exactAlarm,
      actionLabel: "Allow Exact Alarm",
      onRequest: () => bridge?.requestExactAlarmPermission?.(),
    },
    {
      key: "batteryExempt",
      label: "Unrestricted Background (Battery)",
      desc: "Prevents Android from freezing background timers or Drive sync.",
      granted: androidPerms.batteryExempt,
      actionLabel: "Allow Background",
      onRequest: () => bridge?.requestIgnoreBatteryOptimizations?.(),
    },
  ] as const;

  return (
    <section className="lw-sync-card">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <span style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: "var(--fs-secondary)" }}>
          <Smartphone size={14} style={{ color: "var(--accent)" }} />
          Android Floating Bubble &amp; Background Permissions
        </span>
      </div>

      {/* Floating Notification Bubble Setting */}
      <label
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          padding: "8px 10px",
          borderRadius: 9,
          background: "var(--bg-app)",
          border: "1px solid var(--border-subtle)",
          cursor: "pointer",
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: "var(--text-meta)", fontWeight: 600, color: "var(--text-primary)" }}>
            Floating Notification Bubble
          </div>
          <div style={{ fontSize: "var(--text-micro)", color: "var(--text-secondary)", lineHeight: 1.4 }}>
            Show the floating timer bubble over other apps when minimizing during a focus session.
          </div>
        </div>
        <input
          type="checkbox"
          checked={bubbleEnabled}
          onChange={(e) => onToggleBubbleEnabled(e.target.checked)}
          style={{ width: 18, height: 18, accentColor: "var(--accent)", flexShrink: 0 }}
        />
      </label>

      {permissionItems.map((perm) => (
        <div
          key={perm.key}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
            paddingTop: 6,
            borderTop: "1px solid var(--border-subtle)",
          }}
        >
          <div style={{ flex: "1 1 200px", minWidth: 0 }}>
            <div style={{ fontSize: "var(--text-meta)", fontWeight: 600, color: "var(--text-primary)" }}>
              {perm.label}
            </div>
            <div style={{ fontSize: "var(--text-micro)", color: "var(--text-secondary)", lineHeight: 1.4 }}>
              {perm.desc}
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                fontSize: "var(--text-micro)",
                fontWeight: 600,
                padding: "3px 8px",
                borderRadius: 999,
                border: `1px solid ${perm.granted === true ? "var(--status-ok)" : perm.granted === null ? "var(--border-subtle)" : "var(--status-warn)"}`,
                color: perm.granted === true ? "var(--status-ok)" : perm.granted === null ? "var(--text-muted)" : "var(--status-warn)",
              }}
            >
              {perm.granted === true ? <CheckCircle2 size={12} /> : <ShieldAlert size={12} />}
              {perm.granted === true ? "Granted" : perm.granted === null ? "Checking…" : "Not Granted"}
            </span>
            <button
              type="button"
              className={perm.granted !== true ? "lw-primary-btn" : "icon-btn bordered"}
              style={{ height: 30, padding: "0 10px", fontSize: "var(--text-micro)" }}
              onClick={() => {
                if (perm.granted !== true) {
                  perm.onRequest();
                }
                window.setTimeout(onRefreshPerms, 250);
              }}
            >
              {perm.granted !== true ? perm.actionLabel : "Recheck"}
            </button>
          </div>
          {perm.key === "overlay" && perm.granted !== true && (
            <div
              style={{
                flexBasis: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                flexWrap: "wrap",
                padding: "6px 8px",
                borderRadius: 7,
                background: "var(--bg-app)",
                border: "1px solid var(--border-subtle)",
                fontSize: "var(--text-micro)",
                color: "var(--text-secondary)",
                lineHeight: 1.4,
              }}
            >
              <span style={{ flex: "1 1 200px" }}>
                If &ldquo;Display over other apps&rdquo; is greyed out on Android 13+, open <strong>App Info → ⋮ → Allow restricted settings</strong> first.
              </span>
              <button
                type="button"
                className="icon-btn bordered"
                style={{ height: 26, padding: "0 8px", fontSize: "var(--text-micro)" }}
                onClick={() => {
                  bridge?.openAppDetailsSettings?.();
                  window.setTimeout(onRefreshPerms, 250);
                }}
              >
                App Info
              </button>
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
