use crate::oauth::storage::{tessera_config_dir as config_dir, unix_now_ms};
use serde::Serialize;
use std::fs;
#[cfg(target_os = "linux")]
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::Child;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveBackupResult {
    pub ok: bool,
    pub location: String,
}

static FOCUS_ALARM_GEN: AtomicU64 = AtomicU64::new(0);
static BREAK_ALARM_GEN: AtomicU64 = AtomicU64::new(0);
static ALARM_RINGING_GEN: AtomicU64 = AtomicU64::new(0);
static ACTIVE_SOUND_CHILD: Mutex<Option<Child>> = Mutex::new(None);
#[cfg(target_os = "linux")]
static ACTIVE_NOTIF_MONITOR: Mutex<Option<(u64, Child)>> = Mutex::new(None);

#[cfg(target_os = "linux")]
fn kill_notif_monitor(expected_gen: Option<u64>) {
    if let Ok(mut guard) = ACTIVE_NOTIF_MONITOR.lock() {
        let should_take = match (expected_gen, guard.as_ref()) {
            (_, None) => false,
            (None, Some(_)) => true,
            (Some(target_gen), Some((gen, _))) => *gen == target_gen,
        };
        if should_take {
            if let Some((_, mut child)) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

pub(crate) fn stop_desktop_alarm_sound() {
    ALARM_RINGING_GEN.fetch_add(1, Ordering::SeqCst);
    if let Ok(mut guard) = ACTIVE_SOUND_CHILD.lock() {
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    #[cfg(target_os = "linux")]
    kill_notif_monitor(None);
}

#[cfg(desktop)]
pub(crate) fn invalidate_focus_alarm() {
    FOCUS_ALARM_GEN.fetch_add(1, Ordering::SeqCst);
    stop_desktop_alarm_sound();
}

pub(crate) fn is_valid_http_url(url: &str) -> bool {
    let trimmed = url.trim();
    let lower = trimmed.to_ascii_lowercase();
    lower.starts_with("https://") || lower.starts_with("http://")
}

#[cfg_attr(any(target_os = "android", target_os = "ios"), allow(unused_variables))]
#[tauri::command]
pub(crate) fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim().to_string();
    if !is_valid_http_url(&trimmed) {
        return Err("Only http/https URLs can be opened externally".to_string());
    }

    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open")
            .arg(&trimmed)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&trimmed)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &trimmed])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "android")]
    {
        return Err("Use Android bridge to open external URLs".to_string());
    }
    #[cfg(not(target_os = "android"))]
    Ok(())
}

fn resolve_unique_backup_path(dir: &std::path::Path, file_name: &str) -> PathBuf {
    let candidate = dir.join(file_name);
    if !candidate.exists() {
        return candidate;
    }
    let path = std::path::Path::new(file_name);
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("tessera-flow-backup");
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("json");
    for suffix in 1..=999 {
        let next = dir.join(format!("{stem}-{suffix}.{ext}"));
        if !next.exists() {
            return next;
        }
    }
    dir.join(format!("{stem}-{}.{ext}", unix_now_ms()))
}

#[tauri::command]
pub(crate) async fn save_backup_file(
    filename: String,
    content: String,
) -> Result<SaveBackupResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let safe_name: String = filename
            .trim()
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        let final_name = if safe_name.is_empty() || safe_name == "." || safe_name == ".." {
            "tessera-flow-backup.json".to_string()
        } else {
            safe_name
        };

        let downloads_dir = std::env::var("XDG_DOWNLOAD_DIR")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var("HOME")
                    .ok()
                    .map(|h| PathBuf::from(h).join("Downloads"))
            })
            .or_else(|| {
                std::env::var("USERPROFILE")
                    .ok()
                    .map(|p| PathBuf::from(p).join("Downloads"))
            })
            .unwrap_or_else(config_dir);

        fs::create_dir_all(&downloads_dir).map_err(|e| e.to_string())?;
        let target = resolve_unique_backup_path(&downloads_dir, &final_name);
        let tmp_name = format!(".{final_name}.{}.{}.tmp", std::process::id(), unix_now_ms());
        let tmp_path = downloads_dir.join(tmp_name);
        if let Err(e) = fs::write(&tmp_path, content.as_bytes()) {
            let _ = fs::remove_file(&tmp_path);
            return Err(e.to_string());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o600));
        }
        if let Err(e) = fs::rename(&tmp_path, &target) {
            let _ = fs::remove_file(&tmp_path);
            return Err(e.to_string());
        }
        Ok(SaveBackupResult {
            ok: true,
            location: target.to_string_lossy().to_string(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) fn escape_applescript_string(s: &str) -> String {
    s.replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', " ")
        .replace('\r', " ")
}

#[cfg(target_os = "linux")]
fn send_linux_dbus_notification(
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
            "Tessera Flow",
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
    // Expected format: "(uint32 42,)"
    stdout
        .split_whitespace()
        .find_map(|tok| tok.trim_end_matches([',', ')']).parse::<u32>().ok())
}

#[cfg(target_os = "linux")]
fn watch_linux_notification_interaction(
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

    // Watchdog ensures `gdbus monitor` does not hang past deadline if no new D-Bus signals arrive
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
                    crate::show_main_window(&app);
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
        let _ = Command::new("notify-send")
            .args(["--app-name=Tessera Flow", title, body])
            .spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let script = format!(
            "display notification \"{}\" with title \"{}\"",
            escape_applescript_string(body),
            escape_applescript_string(title)
        );
        let _ = Command::new("osascript").args(["-e", &script]).spawn();
    }
    #[cfg(target_os = "windows")]
    {
        let ps_script = "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null; \
             $t = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02); \
             $t.GetElementsByTagName('text').Item(0).AppendChild($t.CreateTextNode($env:TESSERA_TOAST_TITLE)) > $null; \
             $t.GetElementsByTagName('text').Item(1).AppendChild($t.CreateTextNode($env:TESSERA_TOAST_BODY)) > $null; \
             [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Tessera Flow').Show([Windows.UI.Notifications.ToastNotification]::new($t))";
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

#[cfg(target_os = "linux")]
fn spawn_linux_sound_once(volume_pct: u8) -> Option<Child> {
    if volume_pct == 0 {
        return None;
    }
    let pw_vol = format!("{:.2}", (volume_pct.min(100) as f32) / 100.0);
    let pa_vol = format!(
        "--volume={}",
        ((volume_pct.min(100) as u32) * 65536) / 100
    );
    let oga_candidates = [
        "/usr/share/sounds/freedesktop/stereo/alarm-clock-elapsed.oga",
        "/usr/share/sounds/freedesktop/stereo/bell.oga",
        "/usr/share/sounds/freedesktop/stereo/complete.oga",
    ];
    for path in oga_candidates {
        if !std::path::Path::new(path).is_file() {
            continue;
        }
        if let Ok(child) = Command::new("pw-play")
            .args(["--volume", &pw_vol, path])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        {
            return Some(child);
        }
        if let Ok(child) = Command::new("paplay")
            .args([&pa_vol, path])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        {
            return Some(child);
        }
    }
    None
}

fn start_desktop_continuous_sound(ring_gen: u64, duration_sec: u64, volume_pct: u8) {
    if volume_pct == 0 {
        return;
    }
    let deadline = Instant::now() + Duration::from_secs(duration_sec.clamp(5, 120));
    std::thread::spawn(move || {
        while Instant::now() < deadline && ALARM_RINGING_GEN.load(Ordering::SeqCst) == ring_gen {
            #[cfg(target_os = "linux")]
            let maybe_child = spawn_linux_sound_once(volume_pct);

            #[cfg(target_os = "macos")]
            let maybe_child = Command::new("afplay")
                .args([
                    "-v",
                    &format!("{:.2}", (volume_pct.min(100) as f32) / 100.0),
                    "/System/Library/Sounds/Glass.aiff",
                ])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .ok();

            #[cfg(any(target_os = "windows", target_os = "android", target_os = "ios"))]
            let maybe_child: Option<Child> = {
                let _ = volume_pct;
                None
            };

            let Some(child) = maybe_child else {
                break;
            };

            if let Ok(mut guard) = ACTIVE_SOUND_CHILD.lock() {
                if ALARM_RINGING_GEN.load(Ordering::SeqCst) != ring_gen {
                    let mut c = child;
                    let _ = c.kill();
                    let _ = c.wait();
                    return;
                }
                *guard = Some(child);
            }

            // Poll child completion in short slices so stop_desktop_alarm_sound kills it promptly
            loop {
                if ALARM_RINGING_GEN.load(Ordering::SeqCst) != ring_gen
                    || Instant::now() >= deadline
                {
                    if let Ok(mut guard) = ACTIVE_SOUND_CHILD.lock() {
                        if let Some(mut c) = guard.take() {
                            let _ = c.kill();
                            let _ = c.wait();
                        }
                    }
                    return;
                }
                let finished = if let Ok(mut guard) = ACTIVE_SOUND_CHILD.lock() {
                    match guard.as_mut() {
                        Some(c) => match c.try_wait() {
                            Ok(Some(_)) | Err(_) => {
                                *guard = None;
                                true
                            }
                            Ok(None) => false,
                        },
                        None => true,
                    }
                } else {
                    true
                };
                if finished {
                    break;
                }
                std::thread::sleep(Duration::from_millis(120));
            }

            // Brief pause between repeats (~650ms)
            for _ in 0..6 {
                if ALARM_RINGING_GEN.load(Ordering::SeqCst) != ring_gen
                    || Instant::now() >= deadline
                {
                    return;
                }
                std::thread::sleep(Duration::from_millis(110));
            }
        }
    });
}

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
    if !running || delay_ms == 0 {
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
