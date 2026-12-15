use std::fs;
#[cfg(all(unix, desktop))]
use std::io::{Read, Write};
use std::path::Path;
#[cfg(all(unix, desktop))]
use std::path::PathBuf;
#[cfg(desktop)]
use std::sync::atomic::{AtomicBool, Ordering};

use loreweft_core::attachments::mime_from_path;
use loreweft_core::vault::Vault;
#[cfg(desktop)]
use tauri::menu::{MenuBuilder, MenuItemBuilder};
#[cfg(desktop)]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
#[cfg(desktop)]
use tauri::{AppHandle, Emitter, WindowEvent};
use tauri::Manager;

mod oauth;
mod tessera;
mod vault_commands;
mod vault_state;

use vault_state::{get_active_vault_root, percent_decode, APP_DATA_DIR};

#[cfg(desktop)]
static TRAY_READY: AtomicBool = AtomicBool::new(false);
#[cfg(desktop)]
static FORCE_EXIT: AtomicBool = AtomicBool::new(false);
#[cfg(desktop)]
static QUIT_IN_PROGRESS: AtomicBool = AtomicBool::new(false);

#[tauri::command]
fn atlas_flush_done(app: tauri::AppHandle) {
    #[cfg(desktop)]
    {
        if QUIT_IN_PROGRESS.load(Ordering::SeqCst) {
            #[cfg(unix)]
            if let Some(p) = instance_socket_path() {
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
fn trigger_graceful_quit(app: &AppHandle) {
    if QUIT_IN_PROGRESS.swap(true, Ordering::SeqCst) {
        return;
    }
    tessera::desktop_alarms::invalidate_focus_alarm();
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
                        new Promise((resolve) => setTimeout(resolve, 1500))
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
                std::thread::sleep(std::time::Duration::from_millis(1800));
                #[cfg(unix)]
                if let Some(p) = instance_socket_path() {
                    let _ = fs::remove_file(p);
                }
                FORCE_EXIT.store(true, Ordering::SeqCst);
                app_handle.exit(0);
            });
            return;
        }
    }
    #[cfg(unix)]
    if let Some(p) = instance_socket_path() {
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
fn toggle_main_window(app: &AppHandle) {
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

#[cfg(all(unix, desktop))]
fn instance_socket_path() -> Option<PathBuf> {
    let home = std::env::var("HOME").ok()?;
    let dir = PathBuf::from(home).join(".config").join("tessera-atlas");
    let _ = fs::create_dir_all(&dir);
    Some(dir.join("instance.sock"))
}

#[cfg(all(unix, desktop))]
enum InstanceRole {
    Primary(Option<std::os::unix::net::UnixListener>),
    SecondaryWoken,
}

/// Attempts to wake an already-running background Loreweft instance.
/// Only exits early when an existing instance explicitly replies `LOREWEFT_ACK`.
#[cfg(all(unix, desktop))]
fn acquire_single_instance() -> InstanceRole {
    use std::os::unix::net::{UnixListener, UnixStream};
    use std::time::Duration;

    let sock_path = match instance_socket_path() {
        Some(p) => p,
        None => return InstanceRole::Primary(None),
    };

    if let Ok(mut stream) = UnixStream::connect(&sock_path) {
        let _ = stream.set_read_timeout(Some(Duration::from_millis(600)));
        if stream.write_all(b"LOREWEFT_SHOW\n").is_ok() {
            let mut ack = [0u8; 32];
            if let Ok(n) = stream.read(&mut ack) {
                if std::str::from_utf8(&ack[..n])
                    .unwrap_or("")
                    .starts_with("LOREWEFT_ACK")
                {
                    return InstanceRole::SecondaryWoken;
                }
            }
        }
    }

    if sock_path.exists() {
        let _ = fs::remove_file(&sock_path);
    }

    InstanceRole::Primary(UnixListener::bind(&sock_path).ok())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(all(unix, desktop))]
    let instance_listener = match acquire_single_instance() {
        InstanceRole::Primary(listener) => listener,
        InstanceRole::SecondaryWoken => return,
    };

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .register_uri_scheme_protocol("loreweft-asset", |_ctx, request| {
            let build_error = |status: u16, msg: &str| {
                tauri::http::Response::builder()
                    .status(status)
                    .header("Content-Type", "text/plain; charset=utf-8")
                    .header("X-Content-Type-Options", "nosniff")
                    .body(msg.as_bytes().to_vec())
                    .unwrap()
            };

            let Some(vault_root) = get_active_vault_root() else {
                return build_error(404, "No active vault");
            };

            let raw_path = request.uri().path().trim_start_matches('/');
            let decoded = percent_decode(raw_path).trim_start_matches("./").to_string();
            if decoded.is_empty() {
                return build_error(400, "Empty asset path");
            }
            if decoded.starts_with('.')
                || decoded.split(['/', '\\']).any(|seg| seg.starts_with('.'))
                || decoded.to_ascii_lowercase().ends_with(".md")
            {
                return build_error(403, "Forbidden path");
            }

            let Ok(vault) = Vault::open(&vault_root) else {
                return build_error(500, "Vault unavailable");
            };
            let Ok(full_path) = vault.resolve_safe_path(Path::new(&decoded)) else {
                return build_error(403, "Forbidden path");
            };
            let Ok(bytes) = fs::read(&full_path) else {
                return build_error(404, "Asset not found");
            };

            let mime = mime_from_path(&full_path);
            let mut resp = tauri::http::Response::builder()
                .status(200)
                .header("Content-Type", mime)
                .header("X-Content-Type-Options", "nosniff")
                .header("Cache-Control", "no-cache");
            if mime == "image/svg+xml" {
                resp = resp.header("Content-Security-Policy", "sandbox");
            }
            resp.body(bytes).unwrap()
        })
        .register_uri_scheme_protocol("tessera-media", |_ctx, request| {
            let build_error = |status: u16, msg: &str| {
                tauri::http::Response::builder()
                    .status(status)
                    .header("Content-Type", "text/plain; charset=utf-8")
                    .header("X-Content-Type-Options", "nosniff")
                    .body(msg.as_bytes().to_vec())
                    .unwrap()
            };

            let uri = request.uri();
            let raw_target = uri
                .query()
                .and_then(|q| {
                    q.split('&').find_map(|pair| {
                        let (k, v) = pair.split_once('=')?;
                        if k == "path" {
                            Some(percent_decode(v))
                        } else {
                            None
                        }
                    })
                })
                .unwrap_or_else(|| {
                    let p = uri.path().trim_start_matches('/');
                    percent_decode(p)
                });

            if raw_target.is_empty() {
                return build_error(400, "Empty media path");
            }

            let Ok(safe_path) = tessera::platform_commands::resolve_scoped_media_path(&raw_target)
            else {
                return build_error(403, "Forbidden media path");
            };

            if safe_path
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with('.'))
            {
                return build_error(403, "Forbidden hidden file");
            }

            let Ok(bytes) = fs::read(&safe_path) else {
                return build_error(404, "Media file not found");
            };

            let mime = mime_from_path(&safe_path);
            let mut resp = tauri::http::Response::builder()
                .status(200)
                .header("Content-Type", mime)
                .header("X-Content-Type-Options", "nosniff")
                .header("Cache-Control", "no-cache");
            if mime == "image/svg+xml" {
                resp = resp.header("Content-Security-Policy", "sandbox");
            }
            resp.body(bytes).unwrap()
        })
        .setup(move |app| {
            if let Ok(data_dir) = app.path().app_data_dir() {
                let _ = fs::create_dir_all(&data_dir);
                let _ = APP_DATA_DIR.set(data_dir.clone());
                #[cfg(mobile)]
                {
                    let mobile_cfg = data_dir.join("config");
                    let _ = fs::create_dir_all(&mobile_cfg);
                    oauth::set_app_config_dir(&mobile_cfg);
                }
            }

            #[cfg(all(unix, desktop))]
            if let Some(listener) = instance_listener {
                let app_handle = app.handle().clone();
                std::thread::spawn(move || {
                    for stream in listener.incoming().flatten() {
                        let mut s = stream;
                        let mut buf = [0u8; 32];
                        if let Ok(n) = s.read(&mut buf) {
                            if std::str::from_utf8(&buf[..n])
                                .unwrap_or("")
                                .starts_with("LOREWEFT_SHOW")
                            {
                                let _ = s.write_all(b"LOREWEFT_ACK\n");
                                show_main_window(&app_handle);
                            }
                        }
                    }
                });
            }

            #[cfg(desktop)]
            {
                let show_item =
                    MenuItemBuilder::with_id("show", "Show / Hide Tessera Atlas").build(app)?;
                let quit_item = MenuItemBuilder::with_id("quit", "Quit Tessera Atlas").build(app)?;
                let menu = MenuBuilder::new(app)
                    .item(&show_item)
                    .separator()
                    .item(&quit_item)
                    .build()?;

                let mut tray_builder = TrayIconBuilder::with_id("atlas-tray")
                    .tooltip("Tessera Atlas — Running in background")
                    .menu(&menu)
                    .show_menu_on_left_click(false)
                    .on_menu_event(|app, event| match event.id().as_ref() {
                        "show" => toggle_main_window(app),
                        "quit" => {
                            trigger_graceful_quit(app);
                        }
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            toggle_main_window(tray.app_handle());
                        }
                    });

                if let Some(icon) = app.default_window_icon().cloned() {
                    tray_builder = tray_builder.icon(icon);
                }
                if tray_builder.build(app).is_ok() {
                    TRAY_READY.store(true, Ordering::SeqCst);
                }
            }
            Ok(())
        });

    #[cfg(desktop)]
    let builder = builder.on_window_event(|window, event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            if window.label() == "main" {
                if FORCE_EXIT.load(Ordering::SeqCst) {
                    return;
                }
                if TRAY_READY.load(Ordering::SeqCst) {
                    api.prevent_close();
                    if let Some(win) = window.app_handle().get_webview_window("main") {
                        let _ = win.eval("window.__loreweftCommitPendingEdits && window.__loreweftCommitPendingEdits(); window.__loreweftFlushPendingWrites && window.__loreweftFlushPendingWrites(); window.__tesseraFlushPendingWrites && window.__tesseraFlushPendingWrites();");
                    }
                    let _ = window.hide();
                    let _ = window.app_handle().emit("tessera-hidden-to-tray", ());
                } else {
                    api.prevent_close();
                    trigger_graceful_quit(window.app_handle());
                }
            }
        }
    });

    builder
        .invoke_handler(tauri::generate_handler![
            atlas_flush_done,
            vault_commands::default_vault_path,
            vault_commands::workspace_create_sandbox_path,
            vault_commands::workspace_list,
            vault_commands::workspace_upsert_registry,
            vault_commands::workspace_remove_registry,
            vault_commands::workspace_reveal_in_os,
            vault_commands::vault_open,
            vault_commands::vault_save_note,
            vault_commands::vault_delete_note,
            vault_commands::vault_create_folder,
            vault_commands::vault_rename_folder,
            vault_commands::vault_delete_folder,
            vault_commands::vault_save_workspace_meta,
            vault_commands::vault_save_boards,
            vault_commands::vault_save_collections,
            vault_commands::vault_save_canvas,
            vault_commands::vault_save_checkpoints,
            vault_commands::vault_save_attachment_bytes,
            vault_commands::vault_save_attachment_at_rel_path,
            vault_commands::vault_import_attachment_file,
            vault_commands::vault_read_attachment_b64,
            vault_commands::vault_list_attachments,
            vault_commands::vault_save_attachments_meta,
            vault_commands::vault_delete_attachment,
            vault_commands::vault_open_attachment_external,
            oauth::commands::oauth_google_status,
            oauth::commands::oauth_google_save_config,
            oauth::commands::oauth_google_sign_in,
            oauth::commands::oauth_google_device_start,
            oauth::commands::oauth_google_device_poll,
            oauth::commands::oauth_google_access_token,
            oauth::commands::oauth_google_disconnect,
            oauth::commands::tessera_oauth_google_status,
            oauth::commands::tessera_oauth_save_config,
            oauth::commands::tessera_oauth_clear_config,
            oauth::commands::tessera_oauth_google_disconnect,
            oauth::commands::tessera_oauth_google_device_start,
            oauth::commands::tessera_oauth_google_device_poll,
            oauth::commands::tessera_oauth_google_token,
            tessera::platform_commands::open_external_url,
            tessera::platform_commands::save_backup_file,
            tessera::platform_commands::tessera_load_snapshot,
            tessera::platform_commands::tessera_save_snapshot,
            tessera::platform_commands::tessera_load_sync_state,
            tessera::platform_commands::tessera_save_sync_state,
            tessera::platform_commands::tessera_save_media_file,
            tessera::platform_commands::tessera_read_media_file_b64,
            tessera::platform_commands::tessera_delete_media_file,
            tessera::platform_commands::tessera_media_storage_info,
            tessera::desktop_alarms::send_desktop_notification,
            tessera::desktop_alarms::sync_desktop_focus_alarm,
            tessera::desktop_alarms::dismiss_desktop_focus_alarm,
            tessera::desktop_alarms::sync_desktop_break_alarm,
            tessera::desktop_alarms::set_desktop_tray_status,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Tessera Atlas application");
}
