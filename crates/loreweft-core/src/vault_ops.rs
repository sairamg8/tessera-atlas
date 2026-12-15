//! Folder management and collision-free path allocation for a [`Vault`].

use std::fs;
use std::path::{Path, PathBuf};

use crate::vault::{Vault, VaultError};

impl Vault {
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
            let Ok(entry) = entry else { continue };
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
                let _ = self.walk_folders(&path, depth + 1, exclude_dir, acc);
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
            // B-38: a missing source is stale UI state; do not silently invent the target folder.
            return Ok(());
        }
        // B-38: case-only rename (`A` -> `a`) on a case-insensitive filesystem: the target "exists"
        // because it is the same directory, so go through a temporary name.
        if to_full.exists()
            && from_full != to_full
            && matches!((fs::canonicalize(&from_full), fs::canonicalize(&to_full)), (Ok(a), Ok(b)) if a == b)
        {
            let tmp = from_full.with_file_name(format!(".rename-tmp-{}", std::process::id()));
            fs::rename(&from_full, &tmp)?;
            return fs::rename(&tmp, &to_full).map_err(|e| {
                let _ = fs::rename(&tmp, &from_full);
                e.into()
            });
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
            // B-02: never `remove_dir_all` - that destroys files the app does not manage
            // (attachments, unparsable notes). Only prune empty directories; if any file
            // remains the final `remove_dir` fails and the folder is left intact.
            prune_empty_dirs(&full)?;
        }
        fs::remove_dir(full)?;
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

/// Removes empty sub-directories bottom-up (never touches files or symlinks).
fn prune_empty_dirs(dir: &Path) -> std::io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let ft = entry.file_type()?;
        if ft.is_dir() && !ft.is_symlink() {
            let p = entry.path();
            prune_empty_dirs(&p)?;
            let _ = fs::remove_dir(&p); // fails (ignored) when non-empty
        }
    }
    Ok(())
}
