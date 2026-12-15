use crate::oauth::storage::unix_now_ms;
#[cfg(target_os = "linux")]
use std::io::{BufRead, BufReader};
use std::process::Child;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};

pub(super) static FOCUS_ALARM_GEN: AtomicU64 = AtomicU64::new(0);
pub(super) static BREAK_ALARM_GEN: AtomicU64 = AtomicU64::new(0);
pub(super) static ALARM_RINGING_GEN: AtomicU64 = AtomicU64::new(0);
pub(super) static ACTIVE_SOUND_CHILD: Mutex<Option<Child>> = Mutex::new(None);
#[cfg(target_os = "linux")]
pub(super) static ACTIVE_NOTIF_MONITOR: Mutex<Option<(u64, Child)>> = Mutex::new(None);

#[cfg(target_os = "linux")]
pub(super) fn kill_notif_monitor(expected_gen: Option<u64>) {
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

mod commands;
mod notify;
mod sound;

#[allow(unused_imports)]
pub(crate) use commands::*;
#[allow(unused_imports)]
pub(crate) use notify::*;
#[allow(unused_imports)]
pub(crate) use sound::*;
