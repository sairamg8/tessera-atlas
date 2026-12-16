use std::fs;
use std::io::{self, Write};
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::frontmatter::{parse_note, serialize_note, ParsedNote};

#[derive(Debug)]
pub enum VaultError {
    Io(io::Error),
    InvalidPath(String),
}

impl From<io::Error> for VaultError {
    fn from(err: io::Error) -> Self {
        Self::Io(err)
    }
}

fn fnv1a_hex(input: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in input.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{:016x}", hash)
}

/// Manages a local-first Markdown vault directory with safe path resolution and atomic persistence.
pub struct Vault {
    pub(crate) root: PathBuf,
}

impl Vault {
    /// Opens an EXISTING vault directory. B-07: never creates the root, so an unmounted drive or a
    /// mistyped path fails loudly instead of becoming an empty "vault".
    pub fn open(root: impl AsRef<Path>) -> Result<Self, VaultError> {
        let root = root.as_ref().to_path_buf();
        if !root.is_dir() {
            return Err(VaultError::Io(io::Error::new(
                io::ErrorKind::NotFound,
                format!("vault directory does not exist: {}", root.display()),
            )));
        }
        fs::create_dir_all(root.join(".loreweft"))?;
        Ok(Self { root })
    }

    /// Creates the vault directory if needed, then opens it. Only for explicit "new workspace" flows.
    pub fn create(root: impl AsRef<Path>) -> Result<Self, VaultError> {
        fs::create_dir_all(root.as_ref())?;
        Self::open(root)
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Resolves a vault-relative path safely, rejecting absolute paths, `..` traversal,
    /// and symlink escapes outside the vault root.
    pub fn resolve_safe_path(&self, rel_path: &Path) -> Result<PathBuf, VaultError> {
        if rel_path.as_os_str().is_empty() || rel_path.is_absolute() {
            return Err(VaultError::InvalidPath(format!(
                "Path must be non-empty and relative: {:?}",
                rel_path
            )));
        }
        for comp in rel_path.components() {
            match comp {
                Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                    return Err(VaultError::InvalidPath(format!(
                        "Path traversal rejected: {:?}",
                        rel_path
                    )));
                }
                _ => {}
            }
        }
        let canon_root = fs::canonicalize(&self.root).map_err(|e| {
            VaultError::InvalidPath(format!("Unable to resolve vault root: {}", e))
        })?;
        let joined = self.root.join(rel_path);

        // Reject any symlink along existing components inside the vault
        let mut cursor = self.root.clone();
        for comp in rel_path.components() {
            if let Component::Normal(seg) = comp {
                cursor.push(seg);
                if let Ok(meta) = fs::symlink_metadata(&cursor) {
                    if meta.file_type().is_symlink() {
                        return Err(VaultError::InvalidPath(format!(
                            "Symlink escape rejected: {:?}",
                            rel_path
                        )));
                    }
                }
            }
        }

        // Canonicalize the nearest existing ancestor (fail closed on error)
        let mut check = joined.as_path();
        while !check.exists() {
            match check.parent() {
                Some(p) => check = p,
                None => {
                    return Err(VaultError::InvalidPath(format!(
                        "Invalid path outside vault root: {:?}",
                        rel_path
                    )));
                }
            }
        }
        let canon_ancestor = fs::canonicalize(check).map_err(|_| {
            VaultError::InvalidPath(format!("Unable to verify path safety: {:?}", rel_path))
        })?;
        if !canon_ancestor.starts_with(&canon_root) {
            return Err(VaultError::InvalidPath(format!(
                "Symlink escape rejected: {:?}",
                rel_path
            )));
        }
        Ok(joined)
    }

    /// Recursively lists all `.md` note paths relative to the vault root (skipping hidden dirs & symlinks).
    pub fn list_markdown_files(&self) -> Result<Vec<PathBuf>, VaultError> {
        let mut results = Vec::new();
        self.walk_dir(&self.root, 0, &mut results)?;
        results.sort();
        Ok(results)
    }

    fn walk_dir(&self, dir: &Path, depth: usize, acc: &mut Vec<PathBuf>) -> Result<(), VaultError> {
        if depth >= 32 {
            return Ok(());
        }
        for entry in fs::read_dir(dir)? {
            // One unreadable entry or folder must not hide the rest of the vault.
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
                let _ = self.walk_dir(&path, depth + 1, acc);
            } else if path
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("md"))
            {
                if let Ok(rel) = path.strip_prefix(&self.root) {
                    acc.push(rel.to_path_buf());
                }
            }
        }
        Ok(())
    }

    /// Reads and parses a note by vault-relative path with collision-free path-hashed fallback IDs.
    pub fn read_note(&self, rel_path: &Path) -> Result<ParsedNote, VaultError> {
        let full = self.resolve_safe_path(rel_path)?;
        let raw = fs::read_to_string(&full)?;
        let fallback_title = rel_path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Untitled");
        let norm_rel = rel_path.to_string_lossy().replace('\\', "/");
        let fallback_id = format!("note_{}", fnv1a_hex(&norm_rel));
        Ok(parse_note(&raw, &fallback_id, fallback_title))
    }

    /// Atomically writes arbitrary bytes to a vault-relative path (`tmp` + `sync_all` + `rename`).
    pub fn write_bytes_atomic(&self, rel_path: &Path, bytes: &[u8]) -> Result<(), VaultError> {
        let full = self.resolve_safe_path(rel_path)?;
        let parent = full.parent().ok_or_else(|| {
            VaultError::InvalidPath(format!("Missing parent directory for {:?}", rel_path))
        })?;
        fs::create_dir_all(parent)?;

        let file_name = full
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("file");
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        static TMP_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let seq = TMP_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let tmp = parent.join(format!(
            ".{}.{}.{}.{}.loreweft.tmp",
            file_name,
            std::process::id(),
            nanos,
            seq
        ));

        let write_res = (|| -> Result<(), VaultError> {
            let mut f = fs::File::create(&tmp)?;
            f.write_all(bytes)?;
            f.sync_all()?;
            Ok(())
        })();
        if let Err(err) = write_res {
            let _ = fs::remove_file(&tmp);
            return Err(err);
        }
        if let Err(err) = fs::rename(&tmp, &full) {
            let _ = fs::remove_file(&tmp);
            return Err(err.into());
        }
        Ok(())
    }

    /// Reads raw bytes from a vault-relative path.
    pub fn read_bytes(&self, rel_path: &Path) -> Result<Vec<u8>, VaultError> {
        let full = self.resolve_safe_path(rel_path)?;
        Ok(fs::read(full)?)
    }

    /// Atomically writes a note to disk (unique `tmp` + `sync_all` + `rename`) for crash safety.
    pub fn write_note_atomic(&self, rel_path: &Path, note: &ParsedNote) -> Result<(), VaultError> {
        let content = serialize_note(note);
        let full = self.resolve_safe_path(rel_path)?;
        let content = match_existing_line_style(&full, content);
        self.write_bytes_atomic(rel_path, content.as_bytes())
    }

    /// Safely deletes a file by vault-relative path, rejecting traversal attempts.
    pub fn delete_note(&self, rel_path: &Path) -> Result<(), VaultError> {
        let full = self.resolve_safe_path(rel_path)?;
        if full.exists() {
            fs::remove_file(&full)?;
        }
        Ok(())
    }
}

/// B-20: keep an existing note's UTF-8 BOM and CRLF line endings, so the first save of a
/// Windows-authored note does not rewrite every line. Only the first 8 KiB are inspected.
pub(crate) fn match_existing_line_style(full: &Path, content: String) -> String {
    use std::io::Read;
    let mut head = Vec::new();
    let Ok(file) = fs::File::open(full) else {
        return content;
    };
    if file.take(8192).read_to_end(&mut head).is_err() {
        return content;
    }
    let bom = head.starts_with(&[0xEF, 0xBB, 0xBF]);
    let crlf = head
        .iter()
        .position(|&b| b == b'\n')
        .is_some_and(|i| i > 0 && head[i - 1] == b'\r');
    let mut out = if crlf {
        content.replace("\r\n", "\n").replace('\n', "\r\n")
    } else {
        content
    };
    if bom {
        out.insert(0, '\u{feff}');
    }
    out
}

#[cfg(test)]
#[path = "vault_tests.rs"]
mod tests;
