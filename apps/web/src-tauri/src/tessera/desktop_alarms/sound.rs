use super::*;

#[cfg(target_os = "linux")]
pub(super) fn spawn_linux_sound_once(volume_pct: u8) -> Option<Child> {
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

/// B-24: Windows had no native alarm sound, so a hidden/minimised app only showed a toast.
/// Plays the stock alarm WAV once through WPF's MediaPlayer (honours volume), hidden window.
#[cfg(target_os = "windows")]
pub(super) fn spawn_windows_sound_once(volume_pct: u8) -> Option<Child> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    if volume_pct == 0 {
        return None;
    }
    let windir = std::env::var("WINDIR").unwrap_or_else(|_| "C:\\Windows".to_string());
    let wav = ["Alarm01.wav", "Alarm02.wav", "notify.wav"]
        .iter()
        .map(|n| std::path::Path::new(&windir).join("Media").join(n))
        .find(|p| p.is_file())?;
    let vol = format!("{:.2}", (volume_pct.min(100) as f32) / 100.0);
    // Path and volume are ours (WINDIR + fixed names, a formatted float), never user input.
    let script = format!(
        "Add-Type -AssemblyName PresentationCore; $p = New-Object System.Windows.Media.MediaPlayer; \
         $p.Open([Uri]'{}'); $p.Volume = {}; $p.Play(); Start-Sleep -Milliseconds 300; \
         while ($p.NaturalDuration.HasTimeSpan -eq $false) {{ Start-Sleep -Milliseconds 50 }}; \
         Start-Sleep -Milliseconds ([int]$p.NaturalDuration.TimeSpan.TotalMilliseconds)",
        wav.to_string_lossy().replace('\'', "''"),
        vol
    );
    Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", &script])
        .creation_flags(CREATE_NO_WINDOW)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .ok()
}

pub(super) fn start_desktop_continuous_sound(ring_gen: u64, duration_sec: u64, volume_pct: u8) {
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

            #[cfg(target_os = "windows")]
            let maybe_child = spawn_windows_sound_once(volume_pct);

            #[cfg(any(target_os = "android", target_os = "ios"))]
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
