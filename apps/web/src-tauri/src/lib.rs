use std::collections::BTreeMap;
use std::fs;
#[cfg(all(unix, desktop))]
use std::io::Read;
use std::io::Write;
use std::path::{Path, PathBuf};
#[cfg(desktop)]
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{OnceLock, RwLock};
use std::time::UNIX_EPOCH;

use base64::Engine as _;
use loreweft_core::attachments::{
    list_attachments, mime_from_path, save_attachment, save_attachment_at_rel_path, AttachmentMeta,
};
use loreweft_core::frontmatter::{NoteFrontmatter, ParsedNote};
use loreweft_core::vault::Vault;
use serde::{Deserialize, Serialize};
#[cfg(desktop)]
use tauri::menu::{MenuBuilder, MenuItemBuilder};
#[cfg(desktop)]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
#[cfg(desktop)]
use tauri::{AppHandle, Emitter, WindowEvent};
use tauri::Manager;

mod oauth;
mod tessera;

#[cfg(desktop)]
static TRAY_READY: AtomicBool = AtomicBool::new(false);
static ACTIVE_VAULT_ROOT: OnceLock<RwLock<Option<PathBuf>>> = OnceLock::new();
static APP_DATA_DIR: OnceLock<PathBuf> = OnceLock::new();

fn active_vault_lock() -> &'static RwLock<Option<PathBuf>> {
    ACTIVE_VAULT_ROOT.get_or_init(|| RwLock::new(None))
}

fn set_active_vault_root(path: &Path) {
    if let Ok(mut guard) = active_vault_lock().write() {
        *guard = Some(path.to_path_buf());
    }
}

fn get_active_vault_root() -> Option<PathBuf> {
    active_vault_lock().read().ok().and_then(|g| g.clone())
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn config_dir() -> Result<PathBuf, String> {
    #[cfg(mobile)]
    {
        let base = APP_DATA_DIR
            .get()
            .cloned()
            .ok_or_else(|| "App data directory not initialized yet".to_string())?;
        let dir = base.join("config");
        fs::create_dir_all(&dir).map_err(|e| format!("Failed to create config dir: {}", e))?;
        return Ok(dir);
    }

    #[cfg(desktop)]
    {
        let home = std::env::var("HOME")
            .or_else(|_| std::env::var("USERPROFILE"))
            .map_err(|_| "Could not determine user home directory".to_string())?;
        let dir = PathBuf::from(home).join(".config").join("loreweft");
        fs::create_dir_all(&dir).map_err(|e| format!("Failed to create config dir: {}", e))?;
        Ok(dir)
    }
}

fn workspaces_registry_path() -> Result<PathBuf, String> {
    Ok(config_dir()?.join("workspaces.json"))
}

fn open_path_in_os(path: &Path) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    let status = std::process::Command::new("xdg-open").arg(path).spawn();
    #[cfg(target_os = "macos")]
    let status = std::process::Command::new("open").arg(path).spawn();
    #[cfg(target_os = "windows")]
    let status = std::process::Command::new("cmd")
        .args(["/C", "start", "", &path.to_string_lossy()])
        .spawn();

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = path;
        return Err("External OS file opener is desktop-only.".to_string());
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    status
        .map(|_| ())
        .map_err(|e| format!("Failed to open path in OS: {}", e))
}

#[cfg(desktop)]
fn show_main_window(app: &AppHandle) {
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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceRecordDto {
    pub id: String,
    pub name: String,
    pub icon: String,
    pub accent_color: String,
    pub storage_kind: String,
    pub path: Option<String>,
    pub attachments_dir: String,
    pub pinned: bool,
    pub created_at: u64,
    pub last_opened_at: u64,
    #[serde(default)]
    pub last_synced_at: Option<u64>,
    #[serde(default)]
    pub deleted_notes: Option<BTreeMap<String, u64>>,
    #[serde(default)]
    pub reset_at: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentPinMeta {
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub pin_updated_at: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentDto {
    pub hash: String,
    pub rel_path: String,
    pub file_name: String,
    pub mime_type: String,
    pub size_bytes: u64,
    pub created_at: u64,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub pin_updated_at: Option<u64>,
}

impl From<AttachmentMeta> for AttachmentDto {
    fn from(m: AttachmentMeta) -> Self {
        Self {
            hash: m.hash,
            rel_path: m.rel_path,
            file_name: m.file_name,
            mime_type: m.mime_type,
            size_bytes: m.size_bytes,
            created_at: m.created_at,
            pinned: false,
            pin_updated_at: None,
        }
    }
}

fn load_attachment_pins(vault: &Vault) -> BTreeMap<String, AttachmentPinMeta> {
    let Ok(raw) = fs::read_to_string(vault.root().join(".loreweft").join("attachments.json")) else {
        return BTreeMap::new();
    };
    serde_json::from_str::<BTreeMap<String, AttachmentPinMeta>>(&raw).unwrap_or_default()
}

fn apply_attachment_pins(vault: &Vault, list: Vec<AttachmentMeta>) -> Vec<AttachmentDto> {
    let pins = load_attachment_pins(vault);
    list.into_iter()
        .map(|m| {
            let mut dto = AttachmentDto::from(m);
            if let Some(pin_meta) = pins.get(&dto.rel_path) {
                dto.pinned = pin_meta.pinned;
                dto.pin_updated_at = pin_meta.pin_updated_at;
            }
            dto
        })
        .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskNoteDto {
    pub id: String,
    pub title: String,
    pub folder: String,
    pub rel_path: String,
    pub status: String,
    pub tags: Vec<String>,
    pub body: String,
    pub favorite: bool,
    #[serde(default)]
    pub pinned: bool,
    pub icon: Option<String>,
    pub created_at: u64,
    pub updated_at: u64,
    pub trashed_at: Option<u64>,
    pub properties: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultSnapshotDto {
    pub vault_path: String,
    pub manifest_json: Option<String>,
    pub notes: Vec<DiskNoteDto>,
    pub folders: Vec<String>,
    pub boards_json: Option<String>,
    pub canvas_json: Option<String>,
    pub collections_json: Option<String>,
    pub checkpoints_json: Option<String>,
    pub attachments: Vec<AttachmentDto>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveNotePayload {
    pub id: String,
    pub title: String,
    pub folder: String,
    pub status: String,
    pub tags: Vec<String>,
    pub body: String,
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub pinned: bool,
    pub icon: Option<String>,
    pub created_at: Option<u64>,
    pub trashed_at: Option<u64>,
    #[serde(default)]
    pub properties: BTreeMap<String, String>,
}

fn sanitize_path_segment(seg: &str) -> String {
    let cleaned: String = seg
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '-',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "Untitled".to_string()
    } else {
        trimmed.chars().take(80).collect()
    }
}

fn sanitize_folder(folder: &str) -> String {
    folder
        .split(['/', '\\'])
        .map(|s| s.trim())
        .filter(|s| !s.is_empty() && *s != "." && *s != "..")
        .map(sanitize_path_segment)
        .collect::<Vec<_>>()
        .join("/")
}

fn read_registry_list() -> Vec<WorkspaceRecordDto> {
    let Ok(path) = workspaces_registry_path() else {
        return Vec::new();
    };
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    serde_json::from_str::<Vec<WorkspaceRecordDto>>(&raw).unwrap_or_default()
}

fn write_registry_list(list: &[WorkspaceRecordDto]) -> Result<(), String> {
    let path = workspaces_registry_path()?;
    let tmp = path.with_extension("json.tmp");
    let json = serde_json::to_string_pretty(list)
        .map_err(|e| format!("Failed to serialize registry: {}", e))?;
    {
        let mut f = fs::File::create(&tmp).map_err(|e| format!("Create tmp failed: {}", e))?;
        f.write_all(json.as_bytes())
            .map_err(|e| format!("Write tmp failed: {}", e))?;
        f.sync_all()
            .map_err(|e| format!("Sync tmp failed: {}", e))?;
    }
    fs::rename(&tmp, &path).map_err(|e| format!("Rename registry failed: {}", e))
}

#[tauri::command]
fn default_vault_path() -> Result<String, String> {
    #[cfg(mobile)]
    {
        let base = APP_DATA_DIR
            .get()
            .cloned()
            .ok_or_else(|| "App data directory not initialized yet".to_string())?;
        let path = base.join("workspaces").join("default");
        fs::create_dir_all(&path)
            .map_err(|e| format!("Failed to create default mobile vault: {}", e))?;
        return Ok(path.to_string_lossy().to_string());
    }

    #[cfg(desktop)]
    {
        let home = std::env::var("HOME")
            .or_else(|_| std::env::var("USERPROFILE"))
            .map_err(|_| "Could not determine user home directory".to_string())?;
        let path = Path::new(&home).join("LoreweftVault");
        Ok(path.to_string_lossy().to_string())
    }
}

#[tauri::command]
fn workspace_create_sandbox_path(id: String) -> Result<String, String> {
    let safe_id = sanitize_path_segment(&id);
    let base = if let Some(app_dir) = APP_DATA_DIR.get() {
        app_dir.join("workspaces")
    } else {
        let home = std::env::var("HOME")
            .or_else(|_| std::env::var("USERPROFILE"))
            .map_err(|_| "Could not determine home directory".to_string())?;
        PathBuf::from(home).join("LoreweftWorkspaces")
    };
    let dir = base.join(safe_id);
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create workspace dir: {}", e))?;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
fn workspace_list() -> Result<Vec<WorkspaceRecordDto>, String> {
    Ok(read_registry_list())
}

#[tauri::command]
fn workspace_upsert_registry(record: WorkspaceRecordDto) -> Result<Vec<WorkspaceRecordDto>, String> {
    let mut list = read_registry_list();
    if let Some(existing) = list.iter_mut().find(|w| w.id == record.id) {
        *existing = record;
    } else {
        list.insert(0, record);
    }
    write_registry_list(&list)?;
    Ok(list)
}

#[tauri::command]
fn workspace_remove_registry(id: String) -> Result<Vec<WorkspaceRecordDto>, String> {
    let mut list = read_registry_list();
    list.retain(|w| w.id != id);
    write_registry_list(&list)?;
    Ok(list)
}

#[tauri::command]
fn workspace_reveal_in_os(path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    if !target.exists() {
        return Err(format!("Path does not exist: {}", path));
    }
    open_path_in_os(&target)
}

#[tauri::command]
fn vault_open(
    vault_path: String,
    attachments_dir: Option<String>,
) -> Result<VaultSnapshotDto, String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    set_active_vault_root(vault.root());

    let files = vault
        .list_markdown_files()
        .map_err(|e| format!("Failed to scan vault: {:?}", e))?;

    let mut notes = Vec::with_capacity(files.len());
    for rel in files {
        match vault.read_note(&rel) {
            Ok(parsed) => {
                let rel_str = rel.to_string_lossy().replace('\\', "/");
                let folder = rel
                    .parent()
                    .and_then(|p| {
                        let s = p.to_string_lossy().replace('\\', "/");
                        if s.is_empty() {
                            None
                        } else {
                            Some(s)
                        }
                    })
                    .unwrap_or_else(|| "Inbox".to_string());

                let updated_at = fs::metadata(vault.root().join(&rel))
                    .and_then(|m| m.modified())
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);

                let created_at = parsed.frontmatter.created_at.unwrap_or(updated_at);

                notes.push(DiskNoteDto {
                    id: parsed.frontmatter.id,
                    title: parsed.frontmatter.title,
                    folder,
                    rel_path: rel_str,
                    status: parsed.frontmatter.status,
                    tags: parsed.frontmatter.tags,
                    body: parsed.body,
                    favorite: parsed.frontmatter.favorite,
                    pinned: parsed.frontmatter.pinned,
                    icon: parsed.frontmatter.icon,
                    created_at,
                    updated_at,
                    trashed_at: parsed.frontmatter.trashed_at,
                    properties: parsed.frontmatter.extra,
                });
            }
            Err(_) => {
                // Skip unreadable files rather than failing the whole vault load
            }
        }
    }

    let meta_dir = vault.root().join(".loreweft");
    let manifest_json = fs::read_to_string(meta_dir.join("workspace.json")).ok();
    let boards_json = fs::read_to_string(meta_dir.join("boards.json")).ok();
    let canvas_json = fs::read_to_string(meta_dir.join("canvas.json")).ok();
    let collections_json = fs::read_to_string(meta_dir.join("collections.json")).ok();
    let checkpoints_json = fs::read_to_string(meta_dir.join("checkpoints.json")).ok();

    let att_dir = attachments_dir.unwrap_or_else(|| "Assets".to_string());
    let folders = vault
        .list_folders(&att_dir)
        .unwrap_or_default()
        .into_iter()
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .collect();
    let attachments = apply_attachment_pins(
        &vault,
        list_attachments(&vault, &att_dir).unwrap_or_default(),
    );

    Ok(VaultSnapshotDto {
        vault_path,
        manifest_json,
        notes,
        folders,
        boards_json,
        canvas_json,
        collections_json,
        checkpoints_json,
        attachments,
    })
}

#[tauri::command]
fn vault_create_folder(vault_path: String, rel_path: String) -> Result<(), String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    let clean = sanitize_folder(&rel_path);
    vault
        .create_folder(Path::new(&clean))
        .map_err(|e| format!("Failed to create folder: {:?}", e))
}

#[tauri::command]
fn vault_rename_folder(vault_path: String, from_rel: String, to_rel: String) -> Result<(), String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    let clean_from = sanitize_folder(&from_rel);
    let clean_to = sanitize_folder(&to_rel);
    vault
        .rename_folder(Path::new(&clean_from), Path::new(&clean_to))
        .map_err(|e| format!("Failed to rename folder: {:?}", e))
}

#[tauri::command]
fn vault_delete_folder(
    vault_path: String,
    rel_path: String,
    recursive: bool,
) -> Result<(), String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    let clean = sanitize_folder(&rel_path);
    vault
        .delete_folder(Path::new(&clean), recursive)
        .map_err(|e| format!("Failed to delete folder: {:?}", e))
}

#[tauri::command]
fn vault_save_note(
    vault_path: String,
    previous_rel_path: Option<String>,
    note: SaveNotePayload,
) -> Result<String, String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    let clean_folder = sanitize_folder(&note.folder);
    let clean_stem = sanitize_path_segment(&note.title);
    let prev_path = previous_rel_path.as_deref().map(Path::new);

    let next_rel = vault
        .allocate_unique_rel_path(&clean_folder, &clean_stem, "md", prev_path)
        .map_err(|e| format!("Failed to allocate unique path: {:?}", e))?;

    let parsed = ParsedNote {
        frontmatter: NoteFrontmatter {
            id: note.id,
            title: note.title,
            status: note.status,
            tags: note.tags,
            favorite: note.favorite,
            pinned: note.pinned,
            icon: note.icon,
            created_at: note.created_at,
            trashed_at: note.trashed_at,
            extra: note.properties,
        },
        body: note.body,
    };

    vault
        .write_note_atomic(&next_rel, &parsed)
        .map_err(|e| format!("Failed to save note atomically: {:?}", e))?;

    let next_rel_str = next_rel.to_string_lossy().replace('\\', "/");
    if let Some(prev) = previous_rel_path {
        if prev != next_rel_str {
            let _ = vault.delete_note(Path::new(&prev));
        }
    }

    Ok(next_rel_str)
}

#[tauri::command]
fn vault_delete_note(vault_path: String, rel_path: String) -> Result<(), String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    vault
        .delete_note(Path::new(&rel_path))
        .map_err(|e| format!("Failed to delete note: {:?}", e))
}

#[tauri::command]
fn vault_save_workspace_meta(vault_path: String, manifest_json: String) -> Result<(), String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    vault
        .write_bytes_atomic(Path::new(".loreweft/workspace.json"), manifest_json.as_bytes())
        .map_err(|e| format!("Failed to save workspace manifest: {:?}", e))
}

#[tauri::command]
fn vault_save_boards(vault_path: String, boards_json: String) -> Result<(), String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    vault
        .write_bytes_atomic(Path::new(".loreweft/boards.json"), boards_json.as_bytes())
        .map_err(|e| format!("Failed to save boards: {:?}", e))
}

#[tauri::command]
fn vault_save_collections(vault_path: String, collections_json: String) -> Result<(), String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    vault
        .write_bytes_atomic(
            Path::new(".loreweft/collections.json"),
            collections_json.as_bytes(),
        )
        .map_err(|e| format!("Failed to save collections: {:?}", e))
}

#[tauri::command]
fn vault_save_canvas(vault_path: String, canvas_json: String) -> Result<(), String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    vault
        .write_bytes_atomic(Path::new(".loreweft/canvas.json"), canvas_json.as_bytes())
        .map_err(|e| format!("Failed to save canvas: {:?}", e))
}

#[tauri::command]
fn vault_save_checkpoints(vault_path: String, checkpoints_json: String) -> Result<(), String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    vault
        .write_bytes_atomic(
            Path::new(".loreweft/checkpoints.json"),
            checkpoints_json.as_bytes(),
        )
        .map_err(|e| format!("Failed to save checkpoints: {:?}", e))
}

#[tauri::command]
fn vault_save_attachment_bytes(
    vault_path: String,
    attachments_dir: String,
    file_name: String,
    bytes_b64: String,
) -> Result<AttachmentDto, String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(bytes_b64.as_bytes())
        .map_err(|e| format!("Invalid base64 payload: {}", e))?;
    let meta = save_attachment(&vault, &attachments_dir, &file_name, &bytes)
        .map_err(|e| format!("Failed to save attachment: {:?}", e))?;
    Ok(AttachmentDto::from(meta))
}

#[tauri::command]
fn vault_save_attachment_at_rel_path(
    vault_path: String,
    rel_path: String,
    bytes_b64: String,
) -> Result<AttachmentDto, String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(bytes_b64.as_bytes())
        .map_err(|e| format!("Invalid base64 payload: {}", e))?;
    let meta = save_attachment_at_rel_path(&vault, &rel_path, &bytes)
        .map_err(|e| format!("Failed to save attachment at path: {:?}", e))?;
    Ok(AttachmentDto::from(meta))
}

#[tauri::command]
fn vault_import_attachment_file(
    vault_path: String,
    attachments_dir: String,
    source_path: String,
) -> Result<AttachmentDto, String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    let src = PathBuf::from(&source_path);
    let file_name = src
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("attachment")
        .to_string();
    let bytes = fs::read(&src).map_err(|e| format!("Failed to read source file: {}", e))?;
    let meta = save_attachment(&vault, &attachments_dir, &file_name, &bytes)
        .map_err(|e| format!("Failed to save attachment: {:?}", e))?;
    Ok(AttachmentDto::from(meta))
}

#[tauri::command]
fn vault_read_attachment_b64(vault_path: String, rel_path: String) -> Result<String, String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    let bytes = vault
        .read_bytes(Path::new(&rel_path))
        .map_err(|e| format!("Failed to read attachment: {:?}", e))?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

#[tauri::command]
fn vault_list_attachments(
    vault_path: String,
    attachments_dir: String,
) -> Result<Vec<AttachmentDto>, String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    let list = list_attachments(&vault, &attachments_dir)
        .map_err(|e| format!("Failed to list attachments: {:?}", e))?;
    Ok(apply_attachment_pins(&vault, list))
}

#[tauri::command]
fn vault_save_attachments_meta(vault_path: String, attachments_json: String) -> Result<(), String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    vault
        .write_bytes_atomic(
            Path::new(".loreweft/attachments.json"),
            attachments_json.as_bytes(),
        )
        .map_err(|e| format!("Failed to save attachment metadata: {:?}", e))
}

#[tauri::command]
fn vault_delete_attachment(vault_path: String, rel_path: String) -> Result<(), String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    vault
        .delete_note(Path::new(&rel_path))
        .map_err(|e| format!("Failed to delete attachment: {:?}", e))
}

#[tauri::command]
fn vault_open_attachment_external(vault_path: String, rel_path: String) -> Result<String, String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    let full = vault
        .resolve_safe_path(Path::new(&rel_path))
        .map_err(|e| format!("Invalid attachment path: {:?}", e))?;
    if !full.exists() {
        return Err("Attachment file does not exist on disk".to_string());
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    open_path_in_os(&full)?;
    Ok(full.to_string_lossy().to_string())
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
        .setup(move |app| {
            if let Ok(data_dir) = app.path().app_data_dir() {
                let _ = fs::create_dir_all(&data_dir);
                let _ = APP_DATA_DIR.set(data_dir.clone());
                #[cfg(mobile)]
                {
                    let mobile_cfg = data_dir.join("config");
                    let _ = fs::create_dir_all(&mobile_cfg);
                    oauth::set_app_config_dir(&mobile_cfg);
                    tessera::oauth_storage::set_mobile_config_dir(&mobile_cfg);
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
                            tessera::platform_commands::invalidate_focus_alarm();
                            if let Some(win) = app.get_webview_window("main") {
                                let _ = win.eval("window.__loreweftFlushPendingWrites && window.__loreweftFlushPendingWrites()");
                            }
                            #[cfg(unix)]
                            if let Some(p) = instance_socket_path() {
                                let _ = fs::remove_file(p);
                            }
                            std::thread::sleep(std::time::Duration::from_millis(120));
                            app.exit(0);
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
            if window.label() == "main" && TRAY_READY.load(Ordering::SeqCst) {
                api.prevent_close();
                if let Some(win) = window.app_handle().get_webview_window("main") {
                    let _ = win.eval("window.__loreweftFlushPendingWrites && window.__loreweftFlushPendingWrites()");
                }
                let _ = window.hide();
                let _ = window.app_handle().emit("tessera-hidden-to-tray", ());
            }
        }
    });

    builder
        .invoke_handler(tauri::generate_handler![
            default_vault_path,
            workspace_create_sandbox_path,
            workspace_list,
            workspace_upsert_registry,
            workspace_remove_registry,
            workspace_reveal_in_os,
            vault_open,
            vault_save_note,
            vault_delete_note,
            vault_create_folder,
            vault_rename_folder,
            vault_delete_folder,
            vault_save_workspace_meta,
            vault_save_boards,
            vault_save_collections,
            vault_save_canvas,
            vault_save_checkpoints,
            vault_save_attachment_bytes,
            vault_save_attachment_at_rel_path,
            vault_import_attachment_file,
            vault_read_attachment_b64,
            vault_list_attachments,
            vault_save_attachments_meta,
            vault_delete_attachment,
            vault_open_attachment_external,
            oauth::oauth_google_status,
            oauth::oauth_google_save_config,
            oauth::oauth_google_sign_in,
            oauth::oauth_google_device_start,
            oauth::oauth_google_device_poll,
            oauth::oauth_google_access_token,
            oauth::oauth_google_disconnect,
            tessera::oauth_commands::tessera_oauth_google_status,
            tessera::oauth_commands::tessera_oauth_save_config,
            tessera::oauth_commands::tessera_oauth_clear_config,
            tessera::oauth_commands::tessera_oauth_google_disconnect,
            tessera::oauth_commands::tessera_oauth_google_device_start,
            tessera::oauth_commands::tessera_oauth_google_device_poll,
            tessera::oauth_commands::tessera_oauth_google_token,
            tessera::platform_commands::open_external_url,
            tessera::platform_commands::save_backup_file,
            tessera::platform_commands::send_desktop_notification,
            tessera::platform_commands::sync_desktop_focus_alarm,
            tessera::platform_commands::dismiss_desktop_focus_alarm,
            tessera::platform_commands::sync_desktop_break_alarm,
            tessera::platform_commands::set_desktop_tray_status,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Tessera Atlas application");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_vault_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "tessera_atlas_lib_test_{}_{}_{}",
            label,
            std::process::id(),
            nanos
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp vault dir");
        dir
    }

    #[test]
    fn workspace_record_dto_preserves_deleted_notes_reset_at_and_legacy_json() {
        let legacy_json = r##"{
            "id": "ws_default",
            "name": "Personal Lore",
            "icon": "🧭",
            "accentColor": "#d49b54",
            "storageKind": "local-folder",
            "path": "/tmp/vault",
            "attachmentsDir": "Assets",
            "pinned": true,
            "createdAt": 1000,
            "lastOpenedAt": 2000
        }"##;
        let legacy: WorkspaceRecordDto =
            serde_json::from_str(legacy_json).expect("deserialize legacy WorkspaceRecordDto");
        assert_eq!(legacy.last_synced_at, None);
        assert_eq!(legacy.deleted_notes, None);
        assert_eq!(legacy.reset_at, None);

        let mut deleted = BTreeMap::new();
        deleted.insert("note_1".to_string(), 5000);
        deleted.insert("note_2".to_string(), 6000);
        let full = WorkspaceRecordDto {
            last_synced_at: Some(4500),
            deleted_notes: Some(deleted.clone()),
            reset_at: Some(6001),
            ..legacy
        };
        let serialized = serde_json::to_string(&full).expect("serialize WorkspaceRecordDto");
        let round_trip: WorkspaceRecordDto =
            serde_json::from_str(&serialized).expect("deserialize full WorkspaceRecordDto");
        assert_eq!(round_trip.last_synced_at, Some(4500));
        assert_eq!(round_trip.deleted_notes, Some(deleted));
        assert_eq!(round_trip.reset_at, Some(6001));
    }

    #[test]
    fn attachment_pins_persist_across_vault_open_and_list() {
        let dir = make_temp_vault_dir("att_pins");
        let dir_str = dir.to_string_lossy().to_string();
        let vault = Vault::open(&dir).expect("open vault");
        let saved = save_attachment(&vault, "Assets", "diagram.png", b"png-bytes-123")
            .expect("save attachment");

        let meta_json = format!(
            r#"{{
                "{}": {{ "pinned": true, "pinUpdatedAt": 1700000000123 }}
            }}"#,
            saved.rel_path
        );
        vault_save_attachments_meta(dir_str.clone(), meta_json).expect("save attachments meta");

        let listed = vault_list_attachments(dir_str.clone(), "Assets".to_string())
            .expect("list attachments");
        assert_eq!(listed.len(), 1);
        assert!(listed[0].pinned);
        assert_eq!(listed[0].pin_updated_at, Some(1700000000123));

        let snap = vault_open(dir_str.clone(), Some("Assets".to_string())).expect("vault_open");
        assert_eq!(snap.attachments.len(), 1);
        assert!(snap.attachments[0].pinned);
        assert_eq!(snap.attachments[0].pin_updated_at, Some(1700000000123));

        let unpinned_json = format!(
            r#"{{
                "{}": {{ "pinned": false, "pinUpdatedAt": 1700000000999 }}
            }}"#,
            saved.rel_path
        );
        vault_save_attachments_meta(dir_str.clone(), unpinned_json)
            .expect("save unpinned meta");
        let listed_after =
            vault_list_attachments(dir_str, "Assets".to_string()).expect("list after unpin");
        assert!(!listed_after[0].pinned);
        assert_eq!(listed_after[0].pin_updated_at, Some(1700000000999));

        let _ = fs::remove_dir_all(&dir);
    }
}
