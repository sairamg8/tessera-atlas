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
        match disk_note_dto(&vault, &rel) {
            Ok(dto) => notes.push(dto),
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
