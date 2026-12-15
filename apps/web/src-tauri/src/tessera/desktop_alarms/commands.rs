use super::*;

#[tauri::command]
pub(crate) fn send_desktop_notification(title: String, body: String) {
    dispatch_desktop_notification(&title, &body);
}

#[tauri::command]
pub(crate) fn dismiss_desktop_focus_alarm() {
    stop_desktop_alarm_sound();
}

#[tauri::command]
pub(crate) fn sync_desktop_focus_alarm(
    app: tauri::AppHandle,
    running: bool,
    delay_ms: u64,
    task_title: String,
    alarm_duration_sec: Option<u64>,
    alarm_volume: Option<u8>,
) {
    let gen = FOCUS_ALARM_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    stop_desktop_alarm_sound();
    if !running {
        return;
    }
    let duration_sec = alarm_duration_sec.unwrap_or(30).clamp(5, 120);
    let volume_pct = alarm_volume.unwrap_or(85).min(100);
    let target_epoch_ms = unix_now_ms().saturating_add(delay_ms);
    std::thread::spawn(move || {
        loop {
            if FOCUS_ALARM_GEN.load(Ordering::SeqCst) != gen {
                return;
            }
            let now = unix_now_ms();
            if now >= target_epoch_ms {
                break;
            }
            let remaining = target_epoch_ms - now;
            std::thread::sleep(Duration::from_millis(remaining.min(250)));
        }
        if FOCUS_ALARM_GEN.load(Ordering::SeqCst) == gen {
            let ring_gen = ALARM_RINGING_GEN.fetch_add(1, Ordering::SeqCst) + 1;
            let _renderer_audible = app
                .get_webview_window("main")
                .map(|window| {
                    window.is_visible().unwrap_or(false)
                        && !window.is_minimized().unwrap_or(false)
                })
                .unwrap_or(false);
            #[cfg(any(target_os = "windows", target_os = "android", target_os = "ios"))]
            let native_ringing = false;
            #[cfg(not(any(target_os = "windows", target_os = "android", target_os = "ios")))]
            let native_ringing = !_renderer_audible;
            if native_ringing {
                start_desktop_continuous_sound(ring_gen, duration_sec, volume_pct);
            }

            let title = "Tessera Atlas — Focus Complete";
            let body = format!(
                "{} finished. Click to open or dismiss to stop alarm.",
                task_title
            );

            #[cfg(target_os = "linux")]
            {
                if let Some(notif_id) = send_linux_dbus_notification(
                    title,
                    &body,
                    true,
                    (duration_sec * 1000) as i32,
                ) {
                    watch_linux_notification_interaction(
                        app.clone(),
                        notif_id,
                        ring_gen,
                        duration_sec,
                    );
                } else {
                    dispatch_desktop_notification(title, &body);
                }
            }
            #[cfg(not(target_os = "linux"))]
            {
                dispatch_desktop_notification(title, &body);
            }

            let _ = app.emit(
                "tessera-focus-complete",
                serde_json::json!({
                    "title": task_title,
                    "nativeRinging": native_ringing
                }),
            );
        }
    });
}

#[tauri::command]
pub(crate) fn sync_desktop_break_alarm(
    app: tauri::AppHandle,
    running: bool,
    delay_ms: u64,
    label: String,
    alarm_volume: Option<u8>,
) {
    let gen = BREAK_ALARM_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    if !running || delay_ms == 0 {
        return;
    }
    let volume_pct = alarm_volume.unwrap_or(85).min(100);
    let target_epoch_ms = unix_now_ms().saturating_add(delay_ms);
    std::thread::spawn(move || {
        loop {
            if BREAK_ALARM_GEN.load(Ordering::SeqCst) != gen {
                return;
            }
            let now = unix_now_ms();
            if now >= target_epoch_ms {
                break;
            }
            let remaining = target_epoch_ms - now;
            std::thread::sleep(Duration::from_millis(remaining.min(250)));
        }
        if BREAK_ALARM_GEN.load(Ordering::SeqCst) == gen {
            let _renderer_audible = app
                .get_webview_window("main")
                .map(|window| {
                    window.is_visible().unwrap_or(false)
                        && !window.is_minimized().unwrap_or(false)
                })
                .unwrap_or(false);
            #[cfg(not(any(target_os = "windows", target_os = "android", target_os = "ios")))]
            if !_renderer_audible {
                let ring_gen = ALARM_RINGING_GEN.fetch_add(1, Ordering::SeqCst) + 1;
                start_desktop_continuous_sound(ring_gen, 8, volume_pct);
            }
            #[cfg(any(target_os = "windows", target_os = "android", target_os = "ios"))]
            let _ = volume_pct;

            let title = "Tessera Atlas — Break Complete";
            let body = format!("{} finished — ready for your next focus block.", label);
            dispatch_desktop_notification(title, &body);
            let _ = app.emit(
                "tessera-break-complete",
                serde_json::json!({ "label": label }),
            );
        }
    });
}

#[tauri::command]
pub(crate) fn set_desktop_tray_status(app: tauri::AppHandle, tooltip: String) {
    #[cfg(desktop)]
    {
        if let Some(tray) = app.tray_by_id("atlas-tray") {
            let safe = if tooltip.trim().is_empty() {
                "Tessera Atlas — Running in background"
            } else {
                tooltip.trim()
            };
            let _ = tray.set_tooltip(Some(safe));
        }
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, tooltip);
    }
}
