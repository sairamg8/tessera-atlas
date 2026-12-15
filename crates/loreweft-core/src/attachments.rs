//! Content-addressed, vault-portable binary attachment storage & MIME utilities.
//! Pure `std` implementation including FIPS 180-4 SHA-256 so hashes match WebCrypto byte-for-byte.

use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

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

const K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

/// Streaming FIPS 180-4 SHA-256 so large attachments never load entirely into RAM.
struct Sha256 {
    h: [u32; 8],
    buf: [u8; 64],
    buf_len: usize,
    total_bytes: u64,
}

impl Sha256 {
    fn new() -> Self {
        Self {
            h: [
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
            ],
            buf: [0u8; 64],
            buf_len: 0,
            total_bytes: 0,
        }
    }

    fn compress(h: &mut [u32; 8], chunk: &[u8; 64]) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = *h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    fn update(&mut self, mut input: &[u8]) {
        self.total_bytes = self.total_bytes.wrapping_add(input.len() as u64);
        if self.buf_len > 0 {
            let need = 64 - self.buf_len;
            let take = need.min(input.len());
            self.buf[self.buf_len..self.buf_len + take].copy_from_slice(&input[..take]);
            self.buf_len += take;
            input = &input[take..];
            if self.buf_len == 64 {
                let block = self.buf;
                Self::compress(&mut self.h, &block);
                self.buf_len = 0;
            }
        }
        while input.len() >= 64 {
            let block: &[u8; 64] = input[..64].try_into().expect("64-byte slice");
            Self::compress(&mut self.h, block);
            input = &input[64..];
        }
        if !input.is_empty() {
            self.buf[..input.len()].copy_from_slice(input);
            self.buf_len = input.len();
        }
    }

    fn finalize_hex(mut self) -> String {
        let bit_len = self.total_bytes.wrapping_mul(8);
        self.buf[self.buf_len] = 0x80;
        self.buf_len += 1;
        if self.buf_len > 56 {
            self.buf[self.buf_len..64].fill(0);
            let block = self.buf;
            Self::compress(&mut self.h, &block);
            self.buf_len = 0;
        }
        self.buf[self.buf_len..56].fill(0);
        self.buf[56..64].copy_from_slice(&bit_len.to_be_bytes());
        let block = self.buf;
        Self::compress(&mut self.h, &block);

        let mut out = String::with_capacity(64);
        for word in self.h {
            out.push_str(&format!("{:08x}", word));
        }
        out
    }
}

/// Computes lowercase hex SHA-256 matching WebCrypto `crypto.subtle.digest("SHA-256", ...)`.
pub fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    hasher.finalize_hex()
}

/// Streams a file from disk in 64 KiB chunks to compute SHA-256 without loading it all into RAM.
pub fn sha256_file(path: &Path) -> Result<String, VaultError> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65_536];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher.finalize_hex())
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

    // Deduplicate against existing files in attachments_dir (same hash AND same extension)
    if let Ok(existing) = list_attachments(vault, dir_name) {
        if let Some(found) = existing.into_iter().find(|a| {
            let a_ext = Path::new(&a.file_name)
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default();
            a.hash == hash && a_ext == ext
        }) {
            return Ok(found);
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
    collect_attachments(vault, &full_dir, &mut items)?;
    items.sort_by_key(|a| std::cmp::Reverse(a.created_at));
    Ok(items)
}

fn collect_attachments(
    vault: &Vault,
    dir: &Path,
    acc: &mut Vec<AttachmentMeta>,
) -> Result<(), VaultError> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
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
            collect_attachments(vault, &path, acc)?;
        } else if path.is_file() {
            if let Ok(rel) = path.strip_prefix(vault.root()) {
                let meta = fs::metadata(&path).ok();
                let size_bytes = meta.as_ref().map(|m| m.len()).unwrap_or(0);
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
mod tests {
    use super::*;

    #[test]
    fn sha256_matches_fips_test_vectors() {
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn save_deduplicate_list_and_delete_attachment() {
        let dir = std::env::temp_dir().join(format!("loreweft_att_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let vault = Vault::open(&dir).expect("open vault");

        let payload = b"fake-png-binary-content";
        let first = save_attachment(&vault, "Assets", "Architecture Diagram.PNG", payload)
            .expect("save first");
        assert!(first.rel_path.starts_with("Assets/architecture-diagram-"));
        assert!(first.rel_path.ends_with(".png"));
        assert_eq!(first.mime_type, "image/png");

        // Saving identical bytes with another name deduplicates to the first file
        let second =
            save_attachment(&vault, "Assets", "Duplicate Copy.png", payload).expect("dedup");
        assert_eq!(first.rel_path, second.rel_path);
        assert_eq!(first.hash, second.hash);

        let all = list_attachments(&vault, "Assets").expect("list");
        assert_eq!(all.len(), 1);

        vault
            .delete_note(Path::new(&first.rel_path))
            .expect("delete");
        let after = list_attachments(&vault, "Assets").expect("list after");
        assert!(after.is_empty());

        let _ = fs::remove_dir_all(&dir);
    }
}
