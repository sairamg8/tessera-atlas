use crate::oauth::storage::tessera_config_dir;
use std::fs;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::time::Duration;
use tauri::Manager;

const SINGLE_INSTANCE_PORT: u16 = 41739;

fn instance_port_file() -> PathBuf {
    tessera_config_dir().join("instance.port")
}

fn try_signal_port(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    if let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(300)) {
        let _ = stream.set_read_timeout(Some(Duration::from_millis(300)));
        let _ = stream.set_write_timeout(Some(Duration::from_millis(300)));
        if stream.write_all(b"TESSERA_SHOW\n").is_ok() {
            let mut ack = [0u8; 16];
            if let Ok(n) = stream.read(&mut ack) {
                if std::str::from_utf8(&ack[..n])
                    .unwrap_or("")
                    .starts_with("TESSERA_ACK")
                {
                    return true;
                }
            }
        }
    }
    false
}

fn record_instance_port(port: u16) {
    let path = instance_port_file();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let _ = fs::write(path, port.to_string());
}

pub(crate) fn show_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

pub(crate) fn toggle_main_window(app: &tauri::AppHandle) {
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

pub(crate) fn try_focus_existing_instance() -> Option<TcpListener> {
    if let Ok(listener) = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], SINGLE_INSTANCE_PORT))) {
        record_instance_port(SINGLE_INSTANCE_PORT);
        return Some(listener);
    }
    if try_signal_port(SINGLE_INSTANCE_PORT) {
        return None;
    }
    if let Ok(raw) = fs::read_to_string(instance_port_file()) {
        if let Ok(recorded_port) = raw.trim().parse::<u16>() {
            if recorded_port != SINGLE_INSTANCE_PORT && try_signal_port(recorded_port) {
                return None;
            }
        }
    }
    // Primary port occupied by an unrelated app; bind a unique ephemeral port and record it
    let listener = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0))).ok()?;
    if let Ok(addr) = listener.local_addr() {
        record_instance_port(addr.port());
    }
    Some(listener)
}
