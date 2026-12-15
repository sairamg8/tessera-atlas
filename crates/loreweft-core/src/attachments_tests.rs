// Unit tests for attachments.rs (kept out of the source file for the 300-line limit).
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
    let vault = Vault::create(&dir).expect("open vault");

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

#[test]
fn at_rel_path_rejects_hidden_and_traversal_targets() {
    let dir = std::env::temp_dir().join(format!("loreweft_att_hidden_{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    let vault = Vault::create(&dir).expect("open vault");
    assert!(save_attachment_at_rel_path(&vault, ".loreweft/workspace.json", b"x").is_err());
    assert!(save_attachment_at_rel_path(&vault, "Assets/.hidden/x.png", b"x").is_err());
    assert!(save_attachment_at_rel_path(&vault, "../escape.png", b"x").is_err());
    assert!(save_attachment_at_rel_path(&vault, "Assets/ok-12345678.png", b"x").is_ok());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn dedupe_distinguishes_same_size_different_content_and_extension() {
    let dir = std::env::temp_dir().join(format!("loreweft_att_dedupe_{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    let vault = Vault::create(&dir).expect("open vault");
    let a = save_attachment(&vault, "Assets", "a.png", b"aaaa").expect("a");
    let b = save_attachment(&vault, "Assets", "b.png", b"bbbb").expect("b");
    let c = save_attachment(&vault, "Assets", "c.jpg", b"aaaa").expect("c");
    assert_ne!(a.rel_path, b.rel_path);
    assert_ne!(a.rel_path, c.rel_path);
    assert_eq!(list_attachments(&vault, "Assets").expect("list").len(), 3);
    let _ = fs::remove_dir_all(&dir);
}
