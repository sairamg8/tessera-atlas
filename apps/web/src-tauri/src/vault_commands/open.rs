use super::*;

#[tauri::command(async)]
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
    let mut skipped_files: Vec<String> = Vec::new();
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

                record_known_mtime(&vault.root().join(&rel), fs_mtime);
                // B-18: an external edit leaves the frontmatter `updatedAt` stale; trust a clearly newer mtime
                // (2 s slack covers the app's own write latency).
                let updated_at = match parsed.frontmatter.updated_at {
                    Some(fm_ts) if fs_mtime > fm_ts.saturating_add(2000) => fs_mtime,
                    Some(fm_ts) => fm_ts,
                    None => fs_mtime,
                };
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
            Err(err) => {
                // Skip unreadable files rather than failing the whole vault load, but leave a trace.
                eprintln!("loreweft: skipping unreadable note {:?}: {:?}", rel, err);
                skipped_files.push(format!("{}: {:?}", rel.to_string_lossy(), err));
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
        skipped_files,
    })
}
