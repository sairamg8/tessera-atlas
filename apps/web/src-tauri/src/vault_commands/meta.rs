use super::*;

#[tauri::command(async)]
pub(crate) fn vault_save_workspace_meta(
    vault_path: String,
    manifest_json: String,
) -> Result<(), String> {
    let vault = open_allowed(&vault_path)?;
    vault
        .write_bytes_atomic(Path::new(".loreweft/workspace.json"), manifest_json.as_bytes())
        .map_err(|e| format!("Failed to save workspace manifest: {:?}", e))
}

#[tauri::command(async)]
pub(crate) fn vault_save_boards(vault_path: String, boards_json: String) -> Result<(), String> {
    let vault = open_allowed(&vault_path)?;
    vault
        .write_bytes_atomic(Path::new(".loreweft/boards.json"), boards_json.as_bytes())
        .map_err(|e| format!("Failed to save boards: {:?}", e))
}

#[tauri::command(async)]
pub(crate) fn vault_save_collections(
    vault_path: String,
    collections_json: String,
) -> Result<(), String> {
    let vault = open_allowed(&vault_path)?;
    vault
        .write_bytes_atomic(
            Path::new(".loreweft/collections.json"),
            collections_json.as_bytes(),
        )
        .map_err(|e| format!("Failed to save collections: {:?}", e))
}

#[tauri::command(async)]
pub(crate) fn vault_save_canvas(vault_path: String, canvas_json: String) -> Result<(), String> {
    let vault = open_allowed(&vault_path)?;
    vault
        .write_bytes_atomic(Path::new(".loreweft/canvas.json"), canvas_json.as_bytes())
        .map_err(|e| format!("Failed to save canvas: {:?}", e))
}

#[tauri::command(async)]
pub(crate) fn vault_save_checkpoints(
    vault_path: String,
    checkpoints_json: String,
) -> Result<(), String> {
    let vault = open_allowed(&vault_path)?;
    vault
        .write_bytes_atomic(
            Path::new(".loreweft/checkpoints.json"),
            checkpoints_json.as_bytes(),
        )
        .map_err(|e| format!("Failed to save checkpoints: {:?}", e))
}
