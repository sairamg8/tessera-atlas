// Unit tests for vault.rs (kept out of the source file for the 300-line limit).
use super::*;
use crate::frontmatter::NoteFrontmatter;
use std::collections::BTreeMap;

#[test]
fn atomic_write_scan_unique_paths_and_reject_traversal() {
    let dir = std::env::temp_dir().join(format!("loreweft_test_{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    let vault = Vault::create(&dir).expect("open vault");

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
    let vault = Vault::create(&dir).expect("open vault");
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

#[test]
fn lists_markdown_files_with_any_extension_case_and_skips_hidden() {
    let dir = std::env::temp_dir().join(format!("loreweft_ext_{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    let vault = Vault::create(&dir).expect("open vault");
    fs::write(dir.join("Upper.MD"), "x").unwrap();
    fs::write(dir.join("lower.md"), "x").unwrap();
    fs::write(dir.join("notes.txt"), "x").unwrap();
    fs::create_dir_all(dir.join(".hidden")).unwrap();
    fs::write(dir.join(".hidden/secret.md"), "x").unwrap();
    let names: Vec<String> = vault
        .list_markdown_files()
        .unwrap()
        .iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect();
    assert_eq!(names, vec!["Upper.MD".to_string(), "lower.md".to_string()]);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn write_keeps_existing_bom_and_crlf_line_endings() {
    let dir = std::env::temp_dir().join(format!("loreweft_crlf_{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    let vault = Vault::create(&dir).expect("open vault");
    let rel = Path::new("Win.md");
    let original = "\u{feff}---\r\nid: W1\r\ntitle: Win\r\n---\r\n\r\nline one\r\nline two\r\n";
    fs::write(dir.join(rel), original).unwrap();

    let parsed = parse_note(original, "W1", "Win");
    vault.write_note_atomic(rel, &parsed).expect("write");
    let bytes = fs::read(dir.join(rel)).unwrap();
    assert!(bytes.starts_with(&[0xEF, 0xBB, 0xBF]), "BOM dropped");
    let text = String::from_utf8(bytes).unwrap();
    assert!(!text.replace("\r\n", "").contains('\n'), "bare LF left: {text:?}");
    assert!(text.contains("line one\r\nline two\r\n"));

    // A plain LF note stays LF with no BOM.
    let rel_lf = Path::new("Unix.md");
    fs::write(dir.join(rel_lf), "---\nid: U1\n---\n\nbody\n").unwrap();
    let parsed = parse_note("---\nid: U1\n---\n\nbody\n", "U1", "Unix");
    vault.write_note_atomic(rel_lf, &parsed).expect("write lf");
    let text = fs::read_to_string(dir.join(rel_lf)).unwrap();
    assert!(!text.contains('\r') && !text.starts_with('\u{feff}'));
    let _ = fs::remove_dir_all(&dir);
}
