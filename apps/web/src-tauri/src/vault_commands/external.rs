//! B-03: notice note files changed, added or deleted outside the app (Obsidian, git, Syncthing,
//! a second machine) while the vault is open, so the UI can reload them instead of silently
//! overwriting them on the next save.
use super::*;
use loreweft_core::vault::VaultError;
use serde::Serialize;

/// Reads one note file into the DTO the UI uses, and remembers its mtime as "seen".
pub(super) fn disk_note_dto(vault: &Vault, rel: &Path) -> Result<DiskNoteDto, VaultError> {
    disk_note_dto_opt(vault, rel, true)
}

/// `mark_seen = false` reads without recording the mtime, so a later save still keeps a copy
/// of this on-disk version in `.loreweft/conflicts/` (used while the user resolves a conflict).
pub(super) fn disk_note_dto_opt(vault: &Vault, rel: &Path, mark_seen: bool) -> Result<DiskNoteDto, VaultError> {
    let parsed = vault.read_note(rel)?;
    let rel_str = rel.to_string_lossy().replace('\\', "/");
    let folder = rel
        .parent()
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Inbox".to_string());

    let full = vault.root().join(rel);
    let fs_mtime = file_mtime_ms(&full).unwrap_or(0);
    if mark_seen {
        record_known_mtime(&full, fs_mtime);
    }
    // B-18: an external edit leaves the frontmatter `updatedAt` stale; trust a clearly newer mtime
    // (2 s slack covers the app's own write latency).
    let updated_at = match parsed.frontmatter.updated_at {
        Some(fm_ts) if fs_mtime > fm_ts.saturating_add(2000) => fs_mtime,
        Some(fm_ts) => fm_ts,
        None => fs_mtime,
    };
    let created_at = parsed.frontmatter.created_at.unwrap_or(updated_at);

    Ok(DiskNoteDto {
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
    })
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExternalChangeDto {
    pub rel_path: String,
    /// `modified`, `added`, `deleted`, or `overwritten` (a save replaced an outside edit; the
    /// outside version is at `copy_path`).
    pub kind: String,
    pub mtime_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub copy_path: Option<String>,
}

/// Compares the vault's note files with the mtimes the app last read or wrote.
/// A `deleted` path is forgotten (reported once); `modified`/`added` paths are reported until
/// the UI reads them with `vault_read_note` (which records the new mtime) or saves over them.
pub(super) fn external_changes(vault: &Vault) -> Result<Vec<ExternalChangeDto>, String> {
    let root = vault.root().to_path_buf();
    let files = vault
        .list_markdown_files()
        .map_err(|e| format!("Failed to scan vault: {:?}", e))?;
    let known: std::collections::HashMap<PathBuf, u64> = known_mtimes_under(&root).into_iter().collect();
    let rel_of = |full: &Path| {
        full.strip_prefix(&root)
            .map(|r| r.to_string_lossy().replace('\\', "/"))
            .unwrap_or_default()
    };

    let mut out = Vec::new();
    let mut on_disk = std::collections::HashSet::with_capacity(files.len());
    for rel in files {
        let full = root.join(&rel);
        let Some(mtime) = file_mtime_ms(&full) else { continue };
        match known.get(&full) {
            Some(&seen) if seen == mtime => {}
            Some(_) => out.push(ExternalChangeDto { rel_path: rel_of(&full), kind: "modified".into(), mtime_ms: mtime, copy_path: None }),
            None => out.push(ExternalChangeDto { rel_path: rel_of(&full), kind: "added".into(), mtime_ms: mtime, copy_path: None }),
        }
        on_disk.insert(full);
    }
    for full in known.keys() {
        if !on_disk.contains(full) {
            out.push(ExternalChangeDto { rel_path: rel_of(full), kind: "deleted".into(), mtime_ms: 0, copy_path: None });
            forget_known_mtime(full);
        }
    }
    {
        let mut kept = PRESERVED_COPIES.lock().unwrap_or_else(|e| e.into_inner());
        kept.retain(|(orig, copy)| {
            if !orig.starts_with(&root) {
                return true;
            }
            out.push(ExternalChangeDto {
                rel_path: rel_of(orig),
                kind: "overwritten".into(),
                mtime_ms: 0,
                copy_path: Some(rel_of(copy)),
            });
            false
        });
    }
    out.sort_by(|a, b| a.rel_path.cmp(&b.rel_path).then(a.kind.cmp(&b.kind)));
    Ok(out)
}

#[tauri::command(async)]
pub(crate) fn vault_check_external_changes(vault_path: String) -> Result<Vec<ExternalChangeDto>, String> {
    // Same lock as saves, so a save between "write file" and "remember mtime" is never misread
    // as an external edit.
    let _guard = NOTE_SAVE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let vault = open_allowed(&vault_path)?;
    external_changes(&vault)
}

/// Re-reads one note from disk (after an external change) and marks that version as seen.
#[tauri::command(async)]
pub(crate) fn vault_read_note(
    vault_path: String,
    rel_path: String,
    mark_seen: Option<bool>,
) -> Result<DiskNoteDto, String> {
    let _guard = NOTE_SAVE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let rel = Path::new(&rel_path);
    let is_note = rel.extension().is_some_and(|e| e.eq_ignore_ascii_case("md"))
        && !rel_path.split(['/', '\\']).any(|seg| seg.starts_with('.'));
    if !is_note {
        return Err("Only visible .md note files can be read".to_string());
    }
    let vault = open_allowed(&vault_path)?;
    disk_note_dto_opt(&vault, rel, mark_seen.unwrap_or(true)).map_err(|e| format!("Failed to read note: {:?}", e))
}
