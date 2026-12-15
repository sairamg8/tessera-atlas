//! Content-addressed, vault-portable binary attachment storage & MIME utilities.
//! Pure `std` implementation including FIPS 180-4 SHA-256 so hashes match WebCrypto byte-for-byte.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

pub use crate::sha256::{sha256_file, sha256_hex};
use crate::vault::{Vault, VaultError};

/// Metadata describing an attachment stored inside a Loreweft workspace.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AttachmentMeta {
    pub hash: String,
    pub rel_path: String,
    pub file_name: String,
    pub mime_type: String,
    pub size_bytes: u64,
    pub created_at: u64,
}

/// Maps a file extension (case-insensitive) to a safe MIME content type.
pub fn mime_from_path(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase());
    match ext.as_deref() {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("avif") => "image/avif",
        Some("bmp") => "image/bmp",
        Some("ico") => "image/x-icon",
        Some("pdf") => "application/pdf",
        Some("mp3") => "audio/mpeg",
        Some("wav") => "audio/wav",
        Some("ogg") => "audio/ogg",
        Some("m4a") => "audio/mp4",
        Some("flac") => "audio/flac",
        Some("mp4") => "video/mp4",
        Some("webm") => "video/webm",
        Some("mov") => "video/quicktime",
        Some("txt") => "text/plain; charset=utf-8",
        Some("md" | "markdown") => "text/markdown; charset=utf-8",
        Some("csv") => "text/csv; charset=utf-8",
        Some("json") => "application/json",
        Some("zip") => "application/zip",
        Some("doc") => "application/msword",
        Some("docx") => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        Some("xls") => "application/vnd.ms-excel",
        Some("xlsx") => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        Some("ppt") => "application/vnd.ms-powerpoint",
        Some("pptx") => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        _ => "application/octet-stream",
    }
}

fn sanitize_slug(raw: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if matches!(ch, ' ' | '-' | '_' | '.') && !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    let trimmed = out.trim_matches('-');
    if trimmed.is_empty() {
        "file".to_string()
    } else {
        trimmed.chars().take(48).collect()
    }
}

/// Saves binary attachment bytes inside `<vault>/<attachments_dir>/` with SHA-256 deduplication.
pub fn save_attachment(
    vault: &Vault,
    attachments_dir: &str,
    original_name: &str,
    bytes: &[u8],
) -> Result<AttachmentMeta, VaultError> {
    let dir_name = if attachments_dir.trim().is_empty() {
        "Assets"
    } else {
        attachments_dir.trim()
    };
    let hash = sha256_hex(bytes);

    let orig_path = Path::new(original_name);
    let stem = orig_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("attachment");
    let ext = orig_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| {
            s.chars()
                .filter(|c| c.is_ascii_alphanumeric())
                .take(12)
                .collect::<String>()
                .to_ascii_lowercase()
        })
        .unwrap_or_default();

    // Deduplicate against existing files (same hash AND same extension). Only files whose size
    // matches are hashed, so saving does not re-read every attachment in the folder.
    if let Ok(full_dir) = vault.resolve_safe_path(Path::new(dir_name)) {
        let mut candidates = Vec::new();
        if full_dir.is_dir()
            && collect_attachments(vault, &full_dir, &mut candidates, Some(bytes.len() as u64))
                .is_ok()
        {
            let found = candidates.into_iter().find(|a| {
                let a_ext = Path::new(&a.file_name)
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|s| s.to_ascii_lowercase())
                    .unwrap_or_default();
                a.hash == hash && a_ext == ext
            });
            if let Some(found) = found {
                return Ok(found);
            }
        }
    }

    let slug = sanitize_slug(stem);
    let short_hash = &hash[..8];
    let file_name = if ext.is_empty() {
        format!("{}-{}", slug, short_hash)
    } else {
        format!("{}-{}.{}", slug, short_hash, ext)
    };
    let rel_path = PathBuf::from(dir_name).join(&file_name);
    vault.write_bytes_atomic(&rel_path, bytes)?;

    let full = vault.resolve_safe_path(&rel_path)?;
    let created_at = fs::metadata(&full)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    Ok(AttachmentMeta {
        hash,
        rel_path: rel_path.to_string_lossy().replace('\\', "/"),
        file_name,
        mime_type: mime_from_path(&rel_path).to_string(),
        size_bytes: bytes.len() as u64,
        created_at,
    })
}

/// Writes attachment bytes at an exact vault-relative path (used by E2EE sync pulls
/// so `Assets/name-hash.ext` does not double-append its hash suffix).
pub fn save_attachment_at_rel_path(
    vault: &Vault,
    rel_path: &str,
    bytes: &[u8],
) -> Result<AttachmentMeta, VaultError> {
    let rel = PathBuf::from(rel_path.trim_start_matches("./").trim_start_matches('/'));
    // Synced paths must stay inside visible vault content: never touch `.loreweft/` or other hidden entries.
    let hidden = rel.components().any(|c| match c {
        std::path::Component::Normal(s) => s.to_string_lossy().starts_with('.'),
        _ => false,
    });
    if hidden || rel.as_os_str().is_empty() {
        return Err(VaultError::InvalidPath(format!(
            "Attachment path must be a visible vault-relative path: {:?}",
            rel_path
        )));
    }
    vault.write_bytes_atomic(&rel, bytes)?;
    let full = vault.resolve_safe_path(&rel)?;
    let created_at = fs::metadata(&full)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let file_name = rel
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("attachment")
        .to_string();
    Ok(AttachmentMeta {
        hash: sha256_hex(bytes),
        rel_path: rel.to_string_lossy().replace('\\', "/"),
        file_name,
        mime_type: mime_from_path(&rel).to_string(),
        size_bytes: bytes.len() as u64,
        created_at,
    })
}

/// Lists all binary attachments inside `<vault>/<attachments_dir>/`.
pub fn list_attachments(
    vault: &Vault,
    attachments_dir: &str,
) -> Result<Vec<AttachmentMeta>, VaultError> {
    let dir_name = if attachments_dir.trim().is_empty() {
        "Assets"
    } else {
        attachments_dir.trim()
    };
    let full_dir = vault.resolve_safe_path(Path::new(dir_name))?;
    if !full_dir.exists() {
        return Ok(Vec::new());
    }

    let mut items = Vec::new();
    collect_attachments(vault, &full_dir, &mut items, None)?;
    items.sort_by_key(|a| std::cmp::Reverse(a.created_at));
    Ok(items)
}

/// Walks `dir` collecting attachment metadata. Unreadable entries/subfolders are skipped.
/// With `only_size`, files of any other size are skipped without being hashed.
fn collect_attachments(
    vault: &Vault,
    dir: &Path,
    acc: &mut Vec<AttachmentMeta>,
    only_size: Option<u64>,
) -> Result<(), VaultError> {
    for entry in fs::read_dir(dir)? {
        let Ok(entry) = entry else { continue };
        if entry.file_type().map(|t| t.is_symlink()).unwrap_or(true) {
            continue;
        }
        let path = entry.path();
        if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
            if name.starts_with('.') {
                continue;
            }
        }
        if path.is_dir() {
            let _ = collect_attachments(vault, &path, acc, only_size);
        } else if path.is_file() {
            if let Ok(rel) = path.strip_prefix(vault.root()) {
                let meta = fs::metadata(&path).ok();
                let size_bytes = meta.as_ref().map(|m| m.len()).unwrap_or(0);
                if only_size.is_some_and(|s| s != size_bytes) {
                    continue;
                }
                let created_at = meta
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);
                if let Ok(hash) = sha256_file(&path) {
                    let file_name = path
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("file")
                        .to_string();
                    acc.push(AttachmentMeta {
                        hash,
                        rel_path: rel.to_string_lossy().replace('\\', "/"),
                        file_name,
                        mime_type: mime_from_path(rel).to_string(),
                        size_bytes,
                        created_at,
                    });
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
#[path = "attachments_tests.rs"]
mod tests;
