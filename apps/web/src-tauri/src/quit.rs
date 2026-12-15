//! Graceful quit, tray toggling and the webview flush handshake (B-09).

use std::fs;
#[cfg(desktop)]
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(desktop)]
use tauri::AppHandle;
use tauri::Manager;

#[cfg(desktop)]
pub(crate) static TRAY_READY: AtomicBool = AtomicBool::new(false);
#[cfg(desktop)]
pub(crate) static FORCE_EXIT: AtomicBool = AtomicBool::new(false);
#[cfg(desktop)]
pub(crate) static QUIT_IN_PROGRESS: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub(crate) fn atlas_flush_done(app: tauri::AppHandle) {
    #[cfg(desktop)]
    {
        if QUIT_IN_PROGRESS.load(Ordering::SeqCst) {
            #[cfg(unix)]
            if let Some(p) = crate::instance::instance_socket_path() {
                let _ = fs::remove_file(p);
            }
            FORCE_EXIT.store(true, Ordering::SeqCst);
            app.exit(0);
        }
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
    }
}

#[cfg(desktop)]
pub(crate) fn trigger_graceful_quit(app: &AppHandle) {
    if QUIT_IN_PROGRESS.swap(true, Ordering::SeqCst) {
        return;
    }
    crate::tessera::desktop_alarms::invalidate_focus_alarm();
    if let Some(win) = app.get_webview_window("main") {
        let script = r#"(async () => {
            try {
                if (typeof window.__loreweftCommitPendingEdits === "function") {
                    window.__loreweftCommitPendingEdits();
                }
                const flushes = [];
                if (typeof window.__loreweftFlushPendingWrites === "function") {
                    flushes.push(Promise.resolve(window.__loreweftFlushPendingWrites()));
                }
                if (typeof window.__tesseraFlushPendingWrites === "function") {
                    flushes.push(Promise.resolve(window.__tesseraFlushPendingWrites()));
                }
                if (flushes.length > 0) {
                    await Promise.race([
                        Promise.allSettled(flushes),
                        new Promise((resolve) => setTimeout(resolve, 10000))
                    ]);
                }
            } catch (_) {}
            try {
                await window.__TAURI_INTERNALS__?.invoke?.("atlas_flush_done");
            } catch (_) {}
        })();"#;
        if win.eval(script).is_ok() {
            let app_handle = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(12000));
                #[cfg(unix)]
                if let Some(p) = crate::instance::instance_socket_path() {
                    let _ = fs::remove_file(p);
                }
                FORCE_EXIT.store(true, Ordering::SeqCst);
                app_handle.exit(0);
            });
            return;
        }
    }
    #[cfg(unix)]
    if let Some(p) = crate::instance::instance_socket_path() {
        let _ = fs::remove_file(p);
    }
    FORCE_EXIT.store(true, Ordering::SeqCst);
    app.exit(0);
}

#[cfg(desktop)]
pub(crate) fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[cfg(desktop)]
pub(crate) fn toggle_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let visible = win.is_visible().unwrap_or(false);
        let minimized = win.is_minimized().unwrap_or(false);
        if visible && !minimized {
            let _ = win.hide();
        } else {
            show_main_window(app);
        }
    }
}
