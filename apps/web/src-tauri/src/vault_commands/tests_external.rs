// B-03: external change detection (kept apart from tests_commands.rs for the 300-line cap).
use super::*;
use std::time::{SystemTime, UNIX_EPOCH};

fn temp_vault(tag: &str) -> (std::path::PathBuf, String) {
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("atlas_ext_{}_{}_{}", tag, std::process::id(), nanos));
    let _ = Vault::create(&dir).expect("create vault");
    crate::vault_state::allow_vault_root(&dir);
    let s = dir.to_string_lossy().to_string();
    (dir, s)
}

fn kinds(list: &[ExternalChangeDto]) -> Vec<(String, String)> {
    list.iter().map(|c| (c.rel_path.clone(), c.kind.clone())).collect()
}

/// Pushes a file's mtime forward so the change is visible even on coarse-mtime filesystems.
fn bump_mtime(path: &Path) {
    let f = fs::OpenOptions::new().write(true).open(path).unwrap();
    let later = SystemTime::now() + std::time::Duration::from_secs(5);
    f.set_modified(later).unwrap();
}

#[test]
fn reports_modified_added_and_deleted_notes_then_settles() {
    let (dir, vp) = temp_vault("detect");
    fs::write(dir.join("A.md"), "---\nid: a\ntitle: A\n---\n\nbody a\n").unwrap();
    fs::write(dir.join("B.md"), "---\nid: b\ntitle: B\n---\n\nbody b\n").unwrap();
    let snap = vault_open(vp.clone(), None).expect("open");
    assert_eq!(snap.notes.len(), 2);
    assert!(vault_check_external_changes(vp.clone()).unwrap().is_empty(), "fresh open must be clean");

    // Outside edits: A changed, B deleted, C created.
    fs::write(dir.join("A.md"), "---\nid: a\ntitle: A\n---\n\nedited elsewhere\n").unwrap();
    bump_mtime(&dir.join("A.md"));
    fs::remove_file(dir.join("B.md")).unwrap();
    fs::write(dir.join("C.md"), "---\nid: c\ntitle: C\n---\n\nnew\n").unwrap();

    let changes = vault_check_external_changes(vp.clone()).unwrap();
    assert_eq!(
        kinds(&changes),
        vec![
            ("A.md".into(), "modified".into()),
            ("B.md".into(), "deleted".into()),
            ("C.md".into(), "added".into()),
        ]
    );

    // A conflict-preview read leaves A reported.
    vault_read_note(vp.clone(), "A.md".into(), Some(false)).unwrap();
    assert!(kinds(&vault_check_external_changes(vp.clone()).unwrap()).contains(&("A.md".into(), "modified".into())));

    // Reading A and C marks them seen; B was reported once and is forgotten.
    let a = vault_read_note(vp.clone(), "A.md".into(), None).unwrap();
    assert_eq!(a.body.trim(), "edited elsewhere");
    vault_read_note(vp.clone(), "C.md".into(), None).unwrap();
    assert!(vault_check_external_changes(vp.clone()).unwrap().is_empty());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn own_saves_and_deletes_are_not_reported_as_external() {
    let (dir, vp) = temp_vault("own");
    let payload = |title: &str| SaveNotePayload {
        id: "n1".into(),
        title: title.into(),
        folder: String::new(),
        status: "backlog".into(),
        tags: vec![],
        body: "x".into(),
        favorite: false,
        pinned: false,
        icon: None,
        created_at: Some(1),
        updated_at: Some(2),
        trashed_at: None,
        properties: Default::default(),
    };
    let rel = vault_save_note(vp.clone(), None, payload("First")).unwrap();
    // Rename through a save: the old path is removed by the app, not externally.
    let rel2 = vault_save_note(vp.clone(), Some(rel), payload("Second")).unwrap();
    assert!(vault_check_external_changes(vp.clone()).unwrap().is_empty());
    vault_delete_note(vp.clone(), rel2).unwrap();
    assert!(vault_check_external_changes(vp.clone()).unwrap().is_empty());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn read_note_refuses_non_note_paths() {
    let (dir, vp) = temp_vault("guard");
    fs::create_dir_all(dir.join(".loreweft")).unwrap();
    fs::write(dir.join(".loreweft/workspace.md"), "x").unwrap();
    fs::write(dir.join("secret.txt"), "x").unwrap();
    assert!(vault_read_note(vp.clone(), ".loreweft/workspace.md".into(), None).is_err());
    assert!(vault_read_note(vp.clone(), "secret.txt".into(), None).is_err());
    assert!(vault_read_note(vp.clone(), "../outside.md".into(), None).is_err());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn save_over_outside_edit_is_reported_once_with_the_kept_copy() {
    let (dir, vp) = temp_vault("overwrite");
    let payload = SaveNotePayload {
        id: "o1".into(),
        title: "Over".into(),
        folder: String::new(),
        status: "backlog".into(),
        tags: vec![],
        body: "mine".into(),
        favorite: false,
        pinned: false,
        icon: None,
        created_at: Some(1),
        updated_at: Some(2),
        trashed_at: None,
        properties: Default::default(),
    };
    let rel = vault_save_note(vp.clone(), None, payload.clone()).unwrap();
    fs::write(dir.join(&rel), "---\nid: o1\ntitle: Over\n---\n\ntheirs\n").unwrap();
    bump_mtime(&dir.join(&rel));
    vault_save_note(vp.clone(), Some(rel.clone()), payload).unwrap();

    let changes = vault_check_external_changes(vp.clone()).unwrap();
    assert_eq!(changes.len(), 1, "{changes:?}");
    assert_eq!(changes[0].kind, "overwritten");
    let copy = changes[0].copy_path.clone().expect("copy path");
    assert!(copy.starts_with(".loreweft/conflicts/"), "{copy}");
    assert!(fs::read_to_string(dir.join(&copy)).unwrap().contains("theirs"));
    assert!(vault_check_external_changes(vp.clone()).unwrap().is_empty(), "reported once");
    let _ = fs::remove_dir_all(&dir);
}
