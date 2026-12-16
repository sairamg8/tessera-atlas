use super::*;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

/// Scale smoke test: `vault_open` over many notes. Default 2000 notes keeps the normal run fast;
/// run `ATLAS_SCALE_NOTES=20000 cargo test -p tessera-atlas-desktop vault_open_scales -- --nocapture`
/// for the heavy-usage numbers (printed to stdout).
#[test]
fn vault_open_scales_with_many_notes() {
    let n: usize = std::env::var("ATLAS_SCALE_NOTES")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(2000);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("atlas_scale_{}_{}", std::process::id(), nanos));
    let _ = Vault::create(&dir).expect("create vault");
    crate::vault_state::allow_vault_root(&dir);

    let body = "Paragraph of text. ".repeat(40);
    for f in 0..20 {
        std::fs::create_dir_all(dir.join("Heavy").join(format!("F{f}"))).unwrap();
    }
    let t = Instant::now();
    for i in 0..n {
        let links = [1usize, 7, 31]
            .iter()
            .map(|k| format!("[[Note {}]]", (i + k) % n))
            .collect::<Vec<_>>()
            .join(" ");
        let md = format!(
            "---\ntitle: Note {i}\ntags: [t{}]\n---\n# Note {i}\n\n{links}\n\n{body}\n",
            i % 30
        );
        std::fs::write(dir.join("Heavy").join(format!("F{}", i % 20)).join(format!("Note {i}.md")), md).unwrap();
    }
    println!("scale: wrote {n} notes in {:?}", t.elapsed());

    let t = Instant::now();
    let snap = vault_open(dir.to_string_lossy().to_string(), None).expect("open");
    let open_ms = t.elapsed();
    println!("scale: vault_open {n} notes -> {} notes in {:?}", snap.notes.len(), open_ms);
    assert_eq!(snap.notes.len(), n);
    assert!(snap.skipped_files.is_empty());
    let json_len = serde_json::to_string(&snap).map(|s| s.len()).unwrap_or(0);
    println!("scale: IPC payload {:.1} MB", json_len as f64 / 1e6);
    assert!(open_ms.as_secs() < 30, "vault_open of {n} notes took {open_ms:?}");
    let _ = std::fs::remove_dir_all(&dir);
}
