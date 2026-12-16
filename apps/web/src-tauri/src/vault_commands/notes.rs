use super::*;

#[tauri::command(async)]
pub(crate) fn vault_create_folder(vault_path: String, rel_path: String) -> Result<(), String> {
    let vault = open_allowed(&vault_path)?;
    let clean = sanitize_folder(&rel_path);
    vault
        .create_folder(Path::new(&clean))
        .map_err(|e| format!("Failed to create folder: {:?}", e))
}

#[tauri::command(async)]
pub(crate) fn vault_rename_folder(
    vault_path: String,
    from_rel: String,
    to_rel: String,
) -> Result<(), String> {
    let vault = open_allowed(&vault_path)?;
    let clean_from = sanitize_folder(&from_rel);
    let clean_to = sanitize_folder(&to_rel);
    vault
        .rename_folder(Path::new(&clean_from), Path::new(&clean_to))
        .map_err(|e| format!("Failed to rename folder: {:?}", e))
}

#[tauri::command(async)]
pub(crate) fn vault_delete_folder(
    vault_path: String,
    rel_path: String,
    recursive: bool,
) -> Result<(), String> {
    let vault = open_allowed(&vault_path)?;
    let clean = sanitize_folder(&rel_path);
    vault
        .delete_folder(Path::new(&clean), recursive)
        .map_err(|e| format!("Failed to delete folder: {:?}", e))
}

/// Serializes note saves so concurrent writes cannot allocate the same filename (TOCTOU).
pub(super) static NOTE_SAVE_LOCK: Mutex<()> = Mutex::new(());

pub(super) fn prev_file_belongs_to(vault: &Vault, prev: &str, note_id: &str) -> bool {
    vault
        .read_note(Path::new(prev))
        .map(|parsed| parsed.frontmatter.id == note_id)
        .unwrap_or(false)
}

#[tauri::command(async)]
pub(crate) fn vault_save_note(
    vault_path: String,
    previous_rel_path: Option<String>,
    note: SaveNotePayload,
) -> Result<String, String> {
    let _guard = NOTE_SAVE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let vault = open_allowed(&vault_path)?;
    let note_id = note.id.clone();
    let mut clean_folder = sanitize_folder(&note.folder);
    let clean_stem = sanitize_path_segment(&note.title);
    let prev_path = previous_rel_path.as_deref().map(Path::new);
    // B-04: root-level notes are reported to the UI as the virtual folder "Inbox"; saving
    // such a note must keep it at the vault root instead of relocating it into `Inbox/`.
    if clean_folder == "Inbox"
        && prev_path.is_some_and(|p| p.parent().is_some_and(|d| d.as_os_str().is_empty()))
    {
        clean_folder = String::new();
    }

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

    preserve_if_externally_modified(&vault, &next_rel);
    vault
        .write_note_atomic(&next_rel, &parsed)
        .map_err(|e| format!("Failed to save note atomically: {:?}", e))?;
    if let Some(ms) = file_mtime_ms(&vault.root().join(&next_rel)) {
        record_known_mtime(&vault.root().join(&next_rel), ms);
    }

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
            // A queued save can carry a stale `previous_rel_path` that a different note now occupies
            // (e.g. a new note reused the old title); only delete the file if it is still this note.
            if !same_file && prev_file_belongs_to(&vault, &prev, &note_id) {
                let _ = vault.delete_note(Path::new(&prev));
                forget_known_mtime(&vault.root().join(&prev));
            }
        }
    }

    Ok(next_rel_str)
}

#[tauri::command(async)]
pub(crate) fn vault_delete_note(vault_path: String, rel_path: String) -> Result<(), String> {
    let _guard = NOTE_SAVE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let vault = open_allowed(&vault_path)?;
    vault
        .delete_note(Path::new(&rel_path))
        .map_err(|e| format!("Failed to delete note: {:?}", e))?;
    forget_known_mtime(&vault.root().join(&rel_path));
    Ok(())
}

// B-03: external-change detection. We remember the mtime we last read/wrote per note file; if the
// file on disk differs at save time something else (Obsidian, git, Syncthing) changed it, so the
// on-disk version is copied to `.loreweft/conflicts/` before we overwrite it. Nothing is lost.
static KNOWN_MTIMES: Mutex<Option<std::collections::HashMap<PathBuf, u64>>> = Mutex::new(None);

pub(super) fn file_mtime_ms(path: &Path) -> Option<u64> {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
}

pub(super) fn record_known_mtime(path: &Path, ms: u64) {
    let mut g = KNOWN_MTIMES.lock().unwrap_or_else(|e| e.into_inner());
    g.get_or_insert_with(Default::default).insert(path.to_path_buf(), ms);
}

/// (original note file, copy kept in `.loreweft/conflicts/`) for saves that overwrote an
/// outside edit, not yet shown to the user.
pub(super) static PRESERVED_COPIES: Mutex<Vec<(PathBuf, PathBuf)>> = Mutex::new(Vec::new());

pub(super) fn forget_known_mtime(path: &Path) {
    let mut g = KNOWN_MTIMES.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(m) = g.as_mut() {
        m.remove(path);
    }
}

/// Every remembered note file under `root` with the mtime the app last read or wrote.
pub(super) fn known_mtimes_under(root: &Path) -> Vec<(PathBuf, u64)> {
    let g = KNOWN_MTIMES.lock().unwrap_or_else(|e| e.into_inner());
    g.as_ref()
        .map(|m| m.iter().filter(|(p, _)| p.starts_with(root)).map(|(p, t)| (p.clone(), *t)).collect())
        .unwrap_or_default()
}

pub(super) fn preserve_if_externally_modified(vault: &Vault, rel: &Path) {
    let full = vault.root().join(rel);
    let Some(now_ms) = file_mtime_ms(&full) else { return };
    let known = {
        let g = KNOWN_MTIMES.lock().unwrap_or_else(|e| e.into_inner());
        g.as_ref().and_then(|m| m.get(&full).copied())
    };
    let Some(known) = known else { return };
    if known == now_ms {
        return;
    }
    let dir = vault.root().join(".loreweft").join("conflicts");
    if fs::create_dir_all(&dir).is_ok() {
        let stem = rel.file_stem().and_then(|s| s.to_str()).unwrap_or("note");
        let dest = dir.join(format!("{}-{}.md", stem, now_ms));
        if fs::copy(&full, &dest).is_ok() {
            eprintln!("loreweft: {:?} changed outside the app; previous copy kept at {:?}", rel, dest);
            // Reported to the UI by the next `vault_check_external_changes`.
            PRESERVED_COPIES
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .push((full.clone(), dest));
        }
    }
}
