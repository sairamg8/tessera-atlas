use super::*;

#[tauri::command(async)]
pub(crate) fn vault_save_attachment_bytes(
    vault_path: String,
    attachments_dir: String,
    file_name: String,
    bytes_b64: String,
) -> Result<AttachmentDto, String> {
    let vault = open_allowed(&vault_path)?;
    // B-16: cap in-memory attachment payloads (the file-import path has its own 1 GiB cap).
    if bytes_b64.len() > MAX_ATTACHMENT_B64 {
        return Err("Attachment is too large (limit 256 MiB).".to_string());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(bytes_b64.as_bytes())
        .map_err(|e| format!("Invalid base64 payload: {}", e))?;
    let meta = save_attachment(&vault, &attachments_dir, &file_name, &bytes)
        .map_err(|e| format!("Failed to save attachment: {:?}", e))?;
    Ok(AttachmentDto::from(meta))
}

#[tauri::command(async)]
pub(crate) fn vault_save_attachment_at_rel_path(
    vault_path: String,
    rel_path: String,
    bytes_b64: String,
) -> Result<AttachmentDto, String> {
    let vault = open_allowed(&vault_path)?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(bytes_b64.as_bytes())
        .map_err(|e| format!("Invalid base64 payload: {}", e))?;
    let meta = save_attachment_at_rel_path(&vault, &rel_path, &bytes)
        .map_err(|e| format!("Failed to save attachment at path: {:?}", e))?;
    Ok(AttachmentDto::from(meta))
}

/// Attachments are fully buffered in memory (hash + base64 IPC), so cap what a single import may load.
const MAX_IMPORT_BYTES: u64 = 1024 * 1024 * 1024;

#[tauri::command(async)]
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
    let vault = open_allowed(&vault_path)?;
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
    let size = fs::metadata(&src)
        .map_err(|e| format!("Failed to read source file: {}", e))?
        .len();
    if size > MAX_IMPORT_BYTES {
        return Err(format!(
            "File is too large to import ({} MiB; limit is {} MiB)",
            size / (1024 * 1024),
            MAX_IMPORT_BYTES / (1024 * 1024)
        ));
    }
    let bytes = fs::read(&src).map_err(|e| format!("Failed to read source file: {}", e))?;
    let meta = save_attachment(&vault, &attachments_dir, &resolved_name, &bytes)
        .map_err(|e| format!("Failed to save attachment: {:?}", e))?;
    Ok(AttachmentDto::from(meta))
}

#[tauri::command(async)]
pub(crate) fn vault_read_attachment_b64(
    vault_path: String,
    rel_path: String,
) -> Result<String, String> {
    reject_hidden_rel(&rel_path)?;
    let vault = open_allowed(&vault_path)?;
    if fs::metadata(vault.root().join(&rel_path)).is_ok_and(|m| m.len() > (MAX_ATTACHMENT_B64 / 4 * 3) as u64) {
        return Err("Attachment is too large to load into memory (limit 256 MiB).".to_string());
    }
    let bytes = vault
        .read_bytes(Path::new(&rel_path))
        .map_err(|e| format!("Failed to read attachment: {:?}", e))?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

#[tauri::command(async)]
pub(crate) fn vault_list_attachments(
    vault_path: String,
    attachments_dir: String,
) -> Result<Vec<AttachmentDto>, String> {
    let vault = open_allowed(&vault_path)?;
    let list = list_attachments(&vault, &attachments_dir)
        .map_err(|e| format!("Failed to list attachments: {:?}", e))?;
    Ok(apply_attachment_pins(&vault, list))
}

#[tauri::command(async)]
pub(crate) fn vault_save_attachments_meta(
    vault_path: String,
    attachments_json: String,
) -> Result<(), String> {
    let vault = open_allowed(&vault_path)?;
    vault
        .write_bytes_atomic(
            Path::new(".loreweft/attachments.json"),
            attachments_json.as_bytes(),
        )
        .map_err(|e| format!("Failed to save attachment metadata: {:?}", e))
}

#[tauri::command(async)]
pub(crate) fn vault_delete_attachment(vault_path: String, rel_path: String) -> Result<(), String> {
    reject_hidden_rel(&rel_path)?;
    let vault = open_allowed(&vault_path)?;
    vault
        .delete_note(Path::new(&rel_path))
        .map_err(|e| format!("Failed to delete attachment: {:?}", e))
}

#[tauri::command(async)]
pub(crate) fn vault_open_attachment_external(
    vault_path: String,
    rel_path: String,
) -> Result<String, String> {
    let vault = open_allowed(&vault_path)?;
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

const MAX_ATTACHMENT_B64: usize = 256 * 1024 * 1024 / 3 * 4;
