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
    root: PathBuf,
}

impl Vault {
    pub fn open(root: impl AsRef<Path>) -> Result<Self, VaultError> {
        let root = root.as_ref().to_path_buf();
        fs::create_dir_all(&root)?;
        fs::create_dir_all(root.join(".loreweft"))?;
        Ok(Self { root })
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
                self.walk_dir(&path, depth + 1, acc)?;
            } else if path.extension().and_then(|e| e.to_str()) == Some("md") {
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

    /// Recursively lists all non-hidden folders (up to 8 levels deep), skipping `exclude_dir` (e.g. `Assets`).
    pub fn list_folders(&self, exclude_dir: &str) -> Result<Vec<PathBuf>, VaultError> {
        let mut results = Vec::new();
        self.walk_folders(&self.root, 0, exclude_dir, &mut results)?;
        results.sort();
        Ok(results)
    }

    fn walk_folders(
        &self,
        dir: &Path,
        depth: usize,
        exclude_dir: &str,
        acc: &mut Vec<PathBuf>,
    ) -> Result<(), VaultError> {
        if depth >= 8 {
            return Ok(());
        }
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            if entry.file_type().map(|t| t.is_symlink()).unwrap_or(true) {
                continue;
            }
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                if name.starts_with('.') {
                    continue;
                }
                if depth == 0 && !exclude_dir.is_empty() && name.eq_ignore_ascii_case(exclude_dir) {
                    continue;
                }
            }
            if let Ok(rel) = path.strip_prefix(&self.root) {
                acc.push(rel.to_path_buf());
                self.walk_folders(&path, depth + 1, exclude_dir, acc)?;
            }
        }
        Ok(())
    }

    /// Creates a folder (up to 8 levels deep) inside the vault safely.
    pub fn create_folder(&self, rel_path: &Path) -> Result<(), VaultError> {
        let depth = rel_path.components().count();
        if depth == 0 || depth > 8 {
            return Err(VaultError::InvalidPath(format!(
                "Folder nesting depth must be 1..=8 (got {})",
                depth
            )));
        }
        let full = self.resolve_safe_path(rel_path)?;
        fs::create_dir_all(full)?;
        Ok(())
    }

    /// Renames or moves a folder safely inside the vault (rejects moving into itself).
    pub fn rename_folder(&self, from_rel: &Path, to_rel: &Path) -> Result<(), VaultError> {
        let depth = to_rel.components().count();
        if depth == 0 || depth > 8 {
            return Err(VaultError::InvalidPath(format!(
                "Target folder nesting depth must be 1..=8 (got {})",
                depth
            )));
        }
        if to_rel.starts_with(from_rel) && to_rel != from_rel {
            return Err(VaultError::InvalidPath(
                "Cannot move a folder inside itself".to_string(),
            ));
        }
        let from_full = self.resolve_safe_path(from_rel)?;
        let to_full = self.resolve_safe_path(to_rel)?;
        if !from_full.exists() {
            fs::create_dir_all(&to_full)?;
            return Ok(());
        }
        if to_full.exists() {
            return Err(VaultError::InvalidPath(format!(
                "Target folder already exists: {:?}",
                to_rel
            )));
        }
        if let Some(parent) = to_full.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::rename(from_full, to_full)?;
        Ok(())
    }

    /// Safely deletes a folder inside the vault.
    pub fn delete_folder(&self, rel_path: &Path, recursive: bool) -> Result<(), VaultError> {
        let full = self.resolve_safe_path(rel_path)?;
        if !full.exists() || !full.is_dir() {
            return Ok(());
        }
        if recursive {
            fs::remove_dir_all(full)?;
        } else {
            fs::remove_dir(full)?;
        }
        Ok(())
    }

    /// Allocates a collision-free relative path inside `folder` (appending ` 2`, ` 3`, ... if occupied
    /// by a different file than `current_rel`).
    pub fn allocate_unique_rel_path(
        &self,
        folder: &str,
        stem: &str,
        ext: &str,
        current_rel: Option<&Path>,
    ) -> Result<PathBuf, VaultError> {
        let clean_stem = if stem.trim().is_empty() {
            "Untitled"
        } else {
            stem.trim()
        };
        let clean_ext = ext.trim_start_matches('.');
        let base_dir = if folder.trim().is_empty() {
            PathBuf::new()
        } else {
            PathBuf::from(folder.trim())
        };

        for idx in 1..10_000u32 {
            let file_name = if idx == 1 {
                format!("{}.{}", clean_stem, clean_ext)
            } else {
                format!("{} {}.{}", clean_stem, idx, clean_ext)
            };
            let candidate = base_dir.join(&file_name);
            let full = self.resolve_safe_path(&candidate)?;
            if !full.exists() {
                return Ok(candidate);
            }
            if let Some(cur) = current_rel {
                if cur == candidate.as_path() {
                    return Ok(candidate);
                }
                if let (Ok(canon_cur), Ok(canon_cand)) = (
                    fs::canonicalize(self.root.join(cur)),
                    fs::canonicalize(&full),
                ) {
                    if canon_cur == canon_cand {
                        return Ok(candidate);
                    }
                }
            }
        }
        Err(VaultError::InvalidPath(
            "Unable to allocate unique filename".to_string(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::frontmatter::NoteFrontmatter;
    use std::collections::BTreeMap;

    #[test]
    fn atomic_write_scan_unique_paths_and_reject_traversal() {
        let dir = std::env::temp_dir().join(format!("loreweft_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let vault = Vault::open(&dir).expect("open vault");

        let note = ParsedNote {
            frontmatter: NoteFrontmatter {
                id: "01TESTID".into(),
                title: "Atomic Note".into(),
                status: "done".into(),
                tags: vec!["rust".into()],
                favorite: true,
                pinned: false,
                icon: Some("📝".into()),
                created_at: Some(12345),
                updated_at: Some(12346),
                trashed_at: None,
                extra: BTreeMap::new(),
            },
            body: "Hello from atomic write.".into(),
        };

        let rel = Path::new("Projects/Atomic Note.md");
        vault.write_note_atomic(rel, &note).expect("atomic write");

        let next = vault
            .allocate_unique_rel_path("Projects", "Atomic Note", "md", None)
            .expect("unique path");
        assert_eq!(next, PathBuf::from("Projects/Atomic Note 2.md"));

        let same = vault
            .allocate_unique_rel_path("Projects", "Atomic Note", "md", Some(rel))
            .expect("same path");
        assert_eq!(same, rel.to_path_buf());

        let files = vault.list_markdown_files().expect("list files");
        assert_eq!(files, vec![rel.to_path_buf()]);

        let loaded = vault.read_note(rel).expect("read back");
        assert_eq!(loaded.frontmatter.id, "01TESTID");
        assert!(loaded.frontmatter.favorite);

        // Two READMEs in different folders produce distinct fallback IDs
        vault
            .write_bytes_atomic(Path::new("A/README.md"), b"# A")
            .expect("write A");
        vault
            .write_bytes_atomic(Path::new("B/README.md"), b"# B")
            .expect("write B");
        let a = vault.read_note(Path::new("A/README.md")).expect("read A");
        let b = vault.read_note(Path::new("B/README.md")).expect("read B");
        assert_ne!(a.frontmatter.id, b.frontmatter.id);

        assert!(matches!(
            vault.write_note_atomic(Path::new("../escape.md"), &note),
            Err(VaultError::InvalidPath(_))
        ));
        assert!(matches!(
            vault.read_note(Path::new("/etc/passwd")),
            Err(VaultError::InvalidPath(_))
        ));

        // Nested folder CRUD & depth/cycle guards
        vault
            .create_folder(Path::new("Work/2026/Q4"))
            .expect("create nested folder");
        let folders = vault.list_folders("Assets").expect("list folders");
        assert!(folders.contains(&PathBuf::from("Work/2026/Q4")));

        assert!(matches!(
            vault.rename_folder(Path::new("Work"), Path::new("Work/Sub")),
            Err(VaultError::InvalidPath(_))
        ));
        vault
            .rename_folder(Path::new("Work/2026"), Path::new("Work/FY26"))
            .expect("rename folder");
        let folders_after = vault.list_folders("Assets").expect("list after rename");
        assert!(folders_after.contains(&PathBuf::from("Work/FY26/Q4")));

        assert!(matches!(
            vault.create_folder(Path::new("1/2/3/4/5/6/7/8/9")),
            Err(VaultError::InvalidPath(_))
        ));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parallel_atomic_writes_to_same_path_never_corrupt_or_leak_tmp() {
        let dir = std::env::temp_dir().join(format!(
            "loreweft_parallel_atomic_{}_{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let vault = Vault::open(&dir).expect("open vault");
        let rel = PathBuf::from("Shared/target.md");
        let handles: Vec<_> = (0..16)
            .map(|i| {
                let vault_root = dir.clone();
                let rel_clone = rel.clone();
                std::thread::spawn(move || {
                    let v = Vault::open(&vault_root).expect("open vault in thread");
                    let payload = format!(
                        "{{\"writer\":{},\"padding\":\"{}\"}}",
                        i,
                        "x".repeat(512)
                    );
                    v.write_bytes_atomic(&rel_clone, payload.as_bytes())
                        .expect("atomic write");
                })
            })
            .collect();
        for h in handles {
            h.join().expect("join thread");
        }
        let final_bytes = vault.read_bytes(&rel).expect("read final");
        let final_str = String::from_utf8(final_bytes).expect("utf8");
        assert!(final_str.starts_with("{\"writer\":"));
        assert!(final_str.ends_with("\"}"));

        let leftover_tmps: Vec<_> = fs::read_dir(dir.join("Shared"))
            .expect("read dir")
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftover_tmps.is_empty(), "leftover tmp files: {:?}", leftover_tmps);
        let _ = fs::remove_dir_all(&dir);
    }
}
