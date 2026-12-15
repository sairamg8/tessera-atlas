use super::*;

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) fn escape_applescript_string(s: &str) -> String {
    s.replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace(['\n', '\r'], " ")
}

#[cfg(target_os = "linux")]
pub(super) fn send_linux_dbus_notification(
    title: &str,
    body: &str,
    with_actions: bool,
    timeout_ms: i32,
) -> Option<u32> {
    let actions = if with_actions {
        "['default', 'Open Tessera', 'stop', 'Stop Alarm']"
    } else {
        "[]"
    };
    let hints = if with_actions {
        "{'urgency': <byte 2>, 'category': <'alarm'>}"
    } else {
        "{'urgency': <byte 1>}"
    };
    let out = Command::new("gdbus")
        .args([
            "call",
            "--session",
            "--dest",
            "org.freedesktop.Notifications",
            "--object-path",
            "/org/freedesktop/Notifications",
            "--method",
            "org.freedesktop.Notifications.Notify",
            "Tessera Atlas",
            "0",
            "alarm-symbolic",
            title,
            body,
            actions,
            hints,
            &timeout_ms.to_string(),
        ])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    stdout
        .split_whitespace()
        .find_map(|tok| tok.trim_end_matches([',', ')']).parse::<u32>().ok())
}

#[cfg(target_os = "linux")]
pub(super) fn watch_linux_notification_interaction(
    app: tauri::AppHandle,
    notif_id: u32,
    ring_gen: u64,
    duration_sec: u64,
) {
    let Ok(mut child) = Command::new("gdbus")
        .args([
            "monitor",
            "--session",
            "--dest",
            "org.freedesktop.Notifications",
            "--object-path",
            "/org/freedesktop/Notifications",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    else {
        return;
    };

    let Some(stdout) = child.stdout.take() else {
        let _ = child.kill();
        return;
    };

    if let Ok(mut guard) = ACTIVE_NOTIF_MONITOR.lock() {
        if let Some((_, mut prev)) = guard.replace((ring_gen, child)) {
            let _ = prev.kill();
            let _ = prev.wait();
        }
    }

    let id_token = format!("(uint32 {notif_id},");
    let deadline = Instant::now() + Duration::from_secs(duration_sec.saturating_add(5));

    std::thread::spawn(move || {
        let now = Instant::now();
        if deadline > now {
            std::thread::sleep(deadline - now);
        }
        kill_notif_monitor(Some(ring_gen));
    });

    std::thread::spawn(move || {
        let reader = BufReader::new(stdout);
        for line in reader.lines().map_while(Result::ok) {
            if ALARM_RINGING_GEN.load(Ordering::SeqCst) != ring_gen || Instant::now() >= deadline {
                break;
            }
            if !line.contains(&id_token) {
                continue;
            }
            let is_action = line.contains("ActionInvoked");
            let is_closed = line.contains("NotificationClosed");
            if is_action || is_closed {
                stop_desktop_alarm_sound();
                let _ = app.emit("tessera-alarm-dismissed", ());
                if is_action && !line.contains("'stop'") {
                    crate::quit::show_main_window(&app);
                }
                break;
            }
        }
        kill_notif_monitor(Some(ring_gen));
    });
}

#[cfg_attr(any(target_os = "android", target_os = "ios"), allow(unused_variables))]
pub(crate) fn dispatch_desktop_notification(title: &str, body: &str) {
    #[cfg(target_os = "linux")]
    {
        if send_linux_dbus_notification(title, body, false, 8000).is_some() {
            return;
        }
        if let Ok(child) = Command::new("notify-send")
            .args(["--app-name=Tessera Atlas", title, body])
            .spawn()
        {
            crate::vault_state::reap_child(child);
        }
    }
    #[cfg(target_os = "macos")]
    {
        let script = format!(
            "display notification \"{}\" with title \"{}\"",
            escape_applescript_string(body),
            escape_applescript_string(title)
        );
        if let Ok(child) = Command::new("osascript").args(["-e", &script]).spawn() {
            crate::vault_state::reap_child(child);
        }
    }
    #[cfg(target_os = "windows")]
    {
        let ps_script = "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null; \
             $t = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02); \
             $t.GetElementsByTagName('text').Item(0).AppendChild($t.CreateTextNode($env:TESSERA_TOAST_TITLE)) > $null; \
             $t.GetElementsByTagName('text').Item(1).AppendChild($t.CreateTextNode($env:TESSERA_TOAST_BODY)) > $null; \
             [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Tessera Atlas').Show([Windows.UI.Notifications.ToastNotification]::new($t))";
        let _ = Command::new("powershell")
            .env("TESSERA_TOAST_TITLE", title)
            .env("TESSERA_TOAST_BODY", body)
            .args([
                "-NoProfile",
                "-WindowStyle",
                "Hidden",
                "-Command",
                ps_script,
            ])
            .spawn();
    }
}
