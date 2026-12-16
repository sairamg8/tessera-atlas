//! File helpers for factory-reset backups: copying a workspace tree and moving restored data's
//! `updatedAt` stamps to "now" so the restore wins over the reset's tombstones during sync.

use std::fs;
use std::path::Path;

/// Recursively copies `src` into `dest` (overwriting files, never deleting). Symlinks are skipped,
/// and so is `skip` (the backups folder, when backing up) in case it sits inside the copied tree.
pub(super) fn copy_tree(src: &Path, dest: &Path, skip: Option<&Path>) -> std::io::Result<()> {
    fs::create_dir_all(dest)?;
    let skip_canon = skip.and_then(|p| fs::canonicalize(p).ok());
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let path = entry.path();
        let ft = entry.file_type()?;
        if ft.is_symlink() {
            continue;
        }
        if let (Some(sk), Ok(c)) = (skip_canon.as_ref(), fs::canonicalize(&path)) {
            if c == *sk || c.starts_with(sk) {
                continue;
            }
        }
        let target = dest.join(entry.file_name());
        if ft.is_dir() {
            copy_tree(&path, &target, skip)?;
        } else if ft.is_file() {
            fs::copy(&path, &target)?;
        }
    }
    Ok(())
}

/// (markdown notes, all files) under `dir`.
pub(super) fn tree_stats(dir: &Path) -> (u64, u64) {
    let Ok(rd) = fs::read_dir(dir) else { return (0, 0) };
    let mut notes = 0;
    let mut files = 0;
    for e in rd.flatten() {
        match e.file_type() {
            Ok(t) if t.is_dir() => {
                let (n, f) = tree_stats(&e.path());
                notes += n;
                files += f;
            }
            Ok(t) if t.is_file() => {
                files += 1;
                if e.path().extension().is_some_and(|x| x.eq_ignore_ascii_case("md")) {
                    notes += 1;
                }
            }
            _ => {}
        }
    }
    (notes, files)
}

/// Sets `updatedAt: <now>` inside a leading `---` frontmatter block (adds the key if missing).
/// Returns None when the text has no frontmatter. Keeps BOM and CRLF line endings.
pub(super) fn stamp_frontmatter(text: &str, now: u64) -> Option<String> {
    let (bom, body) = match text.strip_prefix('\u{feff}') {
        Some(rest) => ("\u{feff}", rest),
        None => ("", text),
    };
    let nl = if body.contains("\r\n") { "\r\n" } else { "\n" };
    let mut lines: Vec<&str> = body.split(nl).collect();
    if lines.first().map(|l| l.trim_end()) != Some("---") {
        return None;
    }
    let close = lines.iter().skip(1).position(|l| l.trim_end() == "---")? + 1;
    let stamp = format!("updatedAt: {now}");
    match (1..close).find(|&i| lines[i].starts_with("updatedAt:")) {
        Some(i) => lines[i] = &stamp,
        None => lines.insert(close, &stamp),
    }
    Some(format!("{bom}{}", lines.join(nl)))
}

/// Sets every numeric `updatedAt` in a JSON document to `now`.
pub(super) fn stamp_json(value: &mut serde_json::Value, now: u64) {
    match value {
        serde_json::Value::Object(map) => {
            for (k, v) in map.iter_mut() {
                if k == "updatedAt" && v.is_number() {
                    *v = serde_json::Value::from(now);
                } else {
                    stamp_json(v, now);
                }
            }
        }
        serde_json::Value::Array(items) => items.iter_mut().for_each(|v| stamp_json(v, now)),
        _ => {}
    }
}

const STAMPED_META: [&str; 4] = ["boards.json", "collections.json", "canvas.json", "checkpoints.json"];

/// Stamps notes (frontmatter) and boards/collections/canvas/checkpoints in a restored workspace.
pub(super) fn freshen_workspace(root: &Path, now: u64) {
    freshen_notes(root, now);
    for name in STAMPED_META {
        let p = root.join(".loreweft").join(name);
        let Ok(raw) = fs::read_to_string(&p) else { continue };
        let Ok(mut v) = serde_json::from_str::<serde_json::Value>(&raw) else { continue };
        stamp_json(&mut v, now);
        if let Ok(out) = serde_json::to_string_pretty(&v) {
            let _ = fs::write(&p, out);
        }
    }
}

fn freshen_notes(dir: &Path, now: u64) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let path = e.path();
        let hidden = e.file_name().to_string_lossy().starts_with('.');
        match e.file_type() {
            Ok(t) if t.is_dir() && !hidden => freshen_notes(&path, now),
            Ok(t) if t.is_file() && path.extension().is_some_and(|x| x.eq_ignore_ascii_case("md")) => {
                let Ok(text) = fs::read_to_string(&path) else { continue };
                if let Some(out) = stamp_frontmatter(&text, now) {
                    let _ = fs::write(&path, out);
                }
            }
            _ => {}
        }
    }
}
