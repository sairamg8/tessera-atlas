use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use base64::Engine as _;
use loreweft_core::attachments::{list_attachments, save_attachment, save_attachment_at_rel_path};
use loreweft_core::frontmatter::{NoteFrontmatter, ParsedNote};
use loreweft_core::vault::Vault;

use crate::vault_state::{
    apply_attachment_pins, open_path_in_os, read_registry_list, sanitize_folder,
    sanitize_path_segment, set_active_vault_root, write_registry_list, AttachmentDto, DiskNoteDto,
    SaveNotePayload, VaultSnapshotDto, WorkspaceRecordDto, APP_DATA_DIR,
};

#[tauri::command]
pub(crate) fn default_vault_path() -> Result<String, String> {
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
        let path = Path::new(&home).join("TesseraAtlasVault");
        Ok(path.to_string_lossy().to_string())
    }
}

#[tauri::command]
pub(crate) fn workspace_create_sandbox_path(id: String) -> Result<String, String> {
    let safe_id = sanitize_path_segment(&id);
    let base = if let Some(app_dir) = APP_DATA_DIR.get() {
        app_dir.join("workspaces")
    } else {
        let home = std::env::var("HOME")
            .or_else(|_| std::env::var("USERPROFILE"))
            .map_err(|_| "Could not determine home directory".to_string())?;
        PathBuf::from(home).join("TesseraAtlasWorkspaces")
    };
    let dir = base.join(safe_id);
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create workspace dir: {}", e))?;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
pub(crate) fn workspace_list() -> Result<Vec<WorkspaceRecordDto>, String> {
    Ok(read_registry_list())
}

/// Guards the registry read-modify-write cycle against lost updates from concurrent calls.
static REGISTRY_LOCK: Mutex<()> = Mutex::new(());

#[tauri::command]
pub(crate) fn workspace_upsert_registry(
    record: WorkspaceRecordDto,
) -> Result<Vec<WorkspaceRecordDto>, String> {
    let _guard = REGISTRY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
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
pub(crate) fn workspace_remove_registry(id: String) -> Result<Vec<WorkspaceRecordDto>, String> {
    let _guard = REGISTRY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut list = read_registry_list();
    list.retain(|w| w.id != id);
    write_registry_list(&list)?;
    Ok(list)
}

#[tauri::command]
pub(crate) fn workspace_reveal_in_os(path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    if !target.exists() {
        return Err(format!("Path does not exist: {}", path));
    }
    open_path_in_os(&target)
}

fn read_meta_json_with_backup(path: &Path) -> Option<String> {
    let raw = fs::read_to_string(path).ok()?;
    let trimmed = raw.trim();
    if !trimmed.is_empty() && serde_json::from_str::<serde_json::Value>(trimmed).is_err() {
        let mut bak_name = path
            .file_name()
            .map(|n| n.to_os_string())
            .unwrap_or_default();
        bak_name.push(".corrupt.bak");
        let _ = fs::copy(path, path.with_file_name(bak_name));
    }
    Some(raw)
}

#[tauri::command]
pub(crate) fn vault_open(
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

                let fs_mtime = fs::metadata(vault.root().join(&rel))
                    .and_then(|m| m.modified())
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);

                let updated_at = parsed.frontmatter.updated_at.unwrap_or(fs_mtime);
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
    let manifest_json = read_meta_json_with_backup(&meta_dir.join("workspace.json"));
    let boards_json = read_meta_json_with_backup(&meta_dir.join("boards.json"));
    let canvas_json = read_meta_json_with_backup(&meta_dir.join("canvas.json"));
    let collections_json = read_meta_json_with_backup(&meta_dir.join("collections.json"));
    let checkpoints_json = read_meta_json_with_backup(&meta_dir.join("checkpoints.json"));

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
pub(crate) fn vault_create_folder(vault_path: String, rel_path: String) -> Result<(), String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    let clean = sanitize_folder(&rel_path);
    vault
        .create_folder(Path::new(&clean))
        .map_err(|e| format!("Failed to create folder: {:?}", e))
}

#[tauri::command]
pub(crate) fn vault_rename_folder(
    vault_path: String,
    from_rel: String,
    to_rel: String,
) -> Result<(), String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    let clean_from = sanitize_folder(&from_rel);
    let clean_to = sanitize_folder(&to_rel);
    vault
        .rename_folder(Path::new(&clean_from), Path::new(&clean_to))
        .map_err(|e| format!("Failed to rename folder: {:?}", e))
}

#[tauri::command]
pub(crate) fn vault_delete_folder(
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

/// Serializes note saves so concurrent writes cannot allocate the same filename (TOCTOU).
static NOTE_SAVE_LOCK: Mutex<()> = Mutex::new(());

#[tauri::command]
pub(crate) fn vault_save_note(
    vault_path: String,
    previous_rel_path: Option<String>,
    note: SaveNotePayload,
) -> Result<String, String> {
    let _guard = NOTE_SAVE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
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
            updated_at: note.updated_at,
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
            let same_file = match (
                std::fs::canonicalize(vault.root().join(&prev)),
                std::fs::canonicalize(vault.root().join(&next_rel)),
            ) {
                (Ok(a), Ok(b)) => a == b,
                _ => false,
            };
            if !same_file {
                let _ = vault.delete_note(Path::new(&prev));
            }
        }
    }

    Ok(next_rel_str)
}

#[tauri::command]
pub(crate) fn vault_delete_note(vault_path: String, rel_path: String) -> Result<(), String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    vault
        .delete_note(Path::new(&rel_path))
        .map_err(|e| format!("Failed to delete note: {:?}", e))
}

#[tauri::command]
pub(crate) fn vault_save_workspace_meta(
    vault_path: String,
    manifest_json: String,
) -> Result<(), String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    vault
        .write_bytes_atomic(Path::new(".loreweft/workspace.json"), manifest_json.as_bytes())
        .map_err(|e| format!("Failed to save workspace manifest: {:?}", e))
}

#[tauri::command]
pub(crate) fn vault_save_boards(vault_path: String, boards_json: String) -> Result<(), String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    vault
        .write_bytes_atomic(Path::new(".loreweft/boards.json"), boards_json.as_bytes())
        .map_err(|e| format!("Failed to save boards: {:?}", e))
}

#[tauri::command]
pub(crate) fn vault_save_collections(
    vault_path: String,
    collections_json: String,
) -> Result<(), String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    vault
        .write_bytes_atomic(
            Path::new(".loreweft/collections.json"),
            collections_json.as_bytes(),
        )
        .map_err(|e| format!("Failed to save collections: {:?}", e))
}

#[tauri::command]
pub(crate) fn vault_save_canvas(vault_path: String, canvas_json: String) -> Result<(), String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    vault
        .write_bytes_atomic(Path::new(".loreweft/canvas.json"), canvas_json.as_bytes())
        .map_err(|e| format!("Failed to save canvas: {:?}", e))
}

#[tauri::command]
pub(crate) fn vault_save_checkpoints(
    vault_path: String,
    checkpoints_json: String,
) -> Result<(), String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    vault
        .write_bytes_atomic(
            Path::new(".loreweft/checkpoints.json"),
            checkpoints_json.as_bytes(),
        )
        .map_err(|e| format!("Failed to save checkpoints: {:?}", e))
}

#[tauri::command]
pub(crate) fn vault_save_attachment_bytes(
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
pub(crate) fn vault_save_attachment_at_rel_path(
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
pub(crate) fn vault_import_attachment_file(
    vault_path: String,
    attachments_dir: String,
    source_path: String,
    file_name: Option<String>,
) -> Result<AttachmentDto, String> {
    if source_path.starts_with("content://") {
        return Err(
            "Cannot read Android content:// URI directly; stage via ContentResolver first"
                .to_string(),
        );
    }
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    let src = PathBuf::from(&source_path);
    let resolved_name = file_name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            src.file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("attachment")
                .to_string()
        });
    let bytes = fs::read(&src).map_err(|e| format!("Failed to read source file: {}", e))?;
    let meta = save_attachment(&vault, &attachments_dir, &resolved_name, &bytes)
        .map_err(|e| format!("Failed to save attachment: {:?}", e))?;
    Ok(AttachmentDto::from(meta))
}

#[tauri::command]
pub(crate) fn vault_read_attachment_b64(
    vault_path: String,
    rel_path: String,
) -> Result<String, String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    let bytes = vault
        .read_bytes(Path::new(&rel_path))
        .map_err(|e| format!("Failed to read attachment: {:?}", e))?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

#[tauri::command]
pub(crate) fn vault_list_attachments(
    vault_path: String,
    attachments_dir: String,
) -> Result<Vec<AttachmentDto>, String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    let list = list_attachments(&vault, &attachments_dir)
        .map_err(|e| format!("Failed to list attachments: {:?}", e))?;
    Ok(apply_attachment_pins(&vault, list))
}

#[tauri::command]
pub(crate) fn vault_save_attachments_meta(
    vault_path: String,
    attachments_json: String,
) -> Result<(), String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    vault
        .write_bytes_atomic(
            Path::new(".loreweft/attachments.json"),
            attachments_json.as_bytes(),
        )
        .map_err(|e| format!("Failed to save attachment metadata: {:?}", e))
}

#[tauri::command]
pub(crate) fn vault_delete_attachment(vault_path: String, rel_path: String) -> Result<(), String> {
    let vault = Vault::open(&vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))?;
    vault
        .delete_note(Path::new(&rel_path))
        .map_err(|e| format!("Failed to delete attachment: {:?}", e))
}

#[tauri::command]
pub(crate) fn vault_open_attachment_external(
    vault_path: String,
    rel_path: String,
) -> Result<String, String> {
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;
    use std::time::UNIX_EPOCH;

    fn make_temp_vault_dir(label: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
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

#[cfg(test)]
#[path = "vault_commands_tests.rs"]
mod vault_commands_tests;
