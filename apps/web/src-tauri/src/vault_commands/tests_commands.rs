use super::*;
use crate::vault_state::{read_registry_list_at, write_registry_list_at};
use std::collections::{BTreeMap, HashSet};
use std::sync::{Arc, Barrier, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

#[test]
fn parallel_vault_save_note_with_identical_titles_produces_distinct_files() {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!(
        "atlas_parallel_same_title_{}_{}",
        std::process::id(),
        nanos
    ));
    let dir_str = dir.to_string_lossy().to_string();
    let _ = Vault::create(&dir).expect("open vault");
    crate::vault_state::allow_vault_root(&dir);

    let count = 16usize;
    let barrier = Arc::new(Barrier::new(count));
    let handles: Vec<_> = (0..count)
        .map(|i| {
            let vault_path = dir_str.clone();
            let b = Arc::clone(&barrier);
            std::thread::spawn(move || {
                b.wait();
                let payload = SaveNotePayload {
                    id: format!("note_{i}"),
                    folder: "Inbox".to_string(),
                    title: "Meeting Notes".to_string(),
                    body: format!("Body from thread {i}"),
                    status: "backlog".to_string(),
                    tags: vec![],
                    favorite: false,
                    pinned: false,
                    icon: None,
                    created_at: Some(1_700_000_000_000 + i as u64),
                    updated_at: Some(1_700_000_000_000 + i as u64),
                    trashed_at: None,
                    properties: BTreeMap::new(),
                };
                vault_save_note(vault_path, None, payload).expect("vault_save_note")
            })
        })
        .collect();

    let paths: HashSet<String> = handles
        .into_iter()
        .map(|h| h.join().expect("join"))
        .collect();
    assert_eq!(paths.len(), count, "expected {count} distinct paths, got {paths:?}");

    let snap = vault_open(dir_str, None).expect("vault_open");
    assert_eq!(snap.notes.len(), count);
    let ids: HashSet<String> = snap.notes.into_iter().map(|n| n.id).collect();
    assert_eq!(ids.len(), count);

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn parallel_registry_rmw_with_lock_preserves_all_records_and_backs_up_corrupt() {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!(
        "atlas_registry_parallel_{}_{}",
        std::process::id(),
        nanos
    ));
    fs::create_dir_all(&dir).expect("create dir");
    let reg_path = dir.join("workspaces.json");

    // 1. Corrupt registry must be backed up to *.json.corrupt.bak before returning empty list
    fs::write(&reg_path, "{corrupt json").expect("write corrupt");
    let recovered = read_registry_list_at(&reg_path);
    assert!(recovered.is_empty());
    let bak_path = find_corrupt_bak(&dir, "workspaces.json");
    assert!(bak_path.exists(), "expected corrupt backup at {:?}", bak_path);
    assert_eq!(
        fs::read_to_string(&bak_path).expect("read bak"),
        "{corrupt json"
    );

    // 2. Parallel read-modify-write under a Mutex preserves all 16 workspace entries
    let lock = Arc::new(Mutex::new(()));
    let count = 16usize;
    let barrier = Arc::new(Barrier::new(count));
    let handles: Vec<_> = (0..count)
        .map(|i| {
            let p = reg_path.clone();
            let l = Arc::clone(&lock);
            let b = Arc::clone(&barrier);
            std::thread::spawn(move || {
                b.wait();
                let _g = l.lock().unwrap_or_else(|e| e.into_inner());
                let mut list = read_registry_list_at(&p);
                let template: WorkspaceRecordDto = serde_json::from_str(
                    r##"{"id":"t","name":"T","icon":"x","accentColor":"#000","storageKind":"local-folder","path":"/tmp","attachmentsDir":"Assets","pinned":false,"createdAt":1000,"lastOpenedAt":2000}"##,
                )
                .expect("template");
                list.push(WorkspaceRecordDto {
                    id: format!("ws_{i}"),
                    name: format!("Workspace {i}"),
                    path: Some(format!("/tmp/ws_{i}")),
                    created_at: 1000 + i as u64,
                    last_opened_at: 2000 + i as u64,
                    ..template
                });
                write_registry_list_at(&p, &list).expect("write registry");
            })
        })
        .collect();

    for h in handles {
        h.join().expect("join");
    }

    let final_list = read_registry_list_at(&reg_path);
    assert_eq!(final_list.len(), count);
    let ids: HashSet<String> = final_list.into_iter().map(|w| w.id).collect();
    assert_eq!(ids.len(), count);

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn vault_open_backs_up_corrupt_boards_and_collections_before_overwrite() {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!(
        "atlas_corrupt_meta_bak_{}_{}",
        std::process::id(),
        nanos
    ));
    let meta_dir = dir.join(".loreweft");
    fs::create_dir_all(&meta_dir).expect("create meta dir");
    fs::write(meta_dir.join("boards.json"), "{broken boards").expect("write corrupt boards");
    fs::write(meta_dir.join("collections.json"), "[broken cols").expect("write corrupt cols");

    let snap = vault_open(dir.to_string_lossy().to_string(), None).expect("vault_open");
    assert_eq!(snap.boards_json.as_deref(), Some("{broken boards"));
    assert_eq!(snap.collections_json.as_deref(), Some("[broken cols"));

    let boards_bak = find_corrupt_bak(&meta_dir, "boards.json");
    let cols_bak = find_corrupt_bak(&meta_dir, "collections.json");
    assert!(boards_bak.exists(), "expected boards.json.corrupt.bak");
    assert!(cols_bak.exists(), "expected collections.json.corrupt.bak");
    assert_eq!(fs::read_to_string(&boards_bak).unwrap(), "{broken boards");
    assert_eq!(fs::read_to_string(&cols_bak).unwrap(), "[broken cols");

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn vault_command_handlers_round_trip_folders_meta_attachments_and_reject_traversal() {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!(
        "atlas_cmd_handlers_{}_{}",
        std::process::id(),
        nanos
    ));
    let dir_str = dir.to_string_lossy().to_string();
    let _ = Vault::create(&dir).expect("open vault");
    crate::vault_state::allow_vault_root(&dir);

    // Folder create, rename, delete
    vault_create_folder(dir_str.clone(), "Projects/Alpha".to_string()).expect("create folder");
    vault_rename_folder(
        dir_str.clone(),
        "Projects/Alpha".to_string(),
        "Projects/Beta".to_string(),
    )
    .expect("rename folder");

    // Save note in renamed folder + delete note
    let rel = vault_save_note(
        dir_str.clone(),
        None,
        SaveNotePayload {
            id: "n_cmd_1".to_string(),
            folder: "Projects/Beta".to_string(),
            title: "RTL مرحبا 🚀".to_string(),
            body: "CJK 日本語 body".to_string(),
            status: "in_progress".to_string(),
            tags: vec!["audit".to_string()],
            favorite: true,
            pinned: true,
            icon: Some("📝".to_string()),
            created_at: Some(1000),
            updated_at: Some(2000),
            trashed_at: None,
            properties: BTreeMap::new(),
        },
    )
    .expect("save note");
    assert!(rel.starts_with("Projects/Beta/"));

    // Boards, collections, checkpoints, workspace meta
    vault_save_boards(dir_str.clone(), r#"[{"id":"b1","name":"Main","nodes":[],"edges":[]}]"#.to_string())
        .expect("save boards");
    vault_save_collections(dir_str.clone(), r#"[]"#.to_string()).expect("save empty collections");
    vault_save_checkpoints(dir_str.clone(), r#"[{"id":"cp1"}]"#.to_string()).expect("save checkpoints");

    let snap = vault_open(dir_str.clone(), Some("Assets".to_string())).expect("vault_open");
    assert_eq!(snap.notes.len(), 1);
    assert_eq!(snap.notes[0].title, "RTL مرحبا 🚀");
    assert_eq!(snap.collections_json.as_deref(), Some("[]"));

    // Delete note & folder
    vault_delete_note(dir_str.clone(), rel).expect("delete note");
    vault_delete_folder(dir_str.clone(), "Projects".to_string(), true).expect("delete folder");

    // Traversal rejection in vault_delete_note / vault_delete_attachment
    assert!(vault_delete_note(dir_str.clone(), "../../etc/passwd".to_string()).is_err());
    assert!(vault_delete_attachment(dir_str, "../secret.png".to_string()).is_err());

    let _ = fs::remove_dir_all(&dir);
}

fn find_corrupt_bak(dir: &std::path::Path, name: &str) -> std::path::PathBuf {
    let prefix = format!("{}.corrupt", name);
    fs::read_dir(dir)
        .expect("read dir")
        .flatten()
        .map(|e| e.path())
        .find(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with(&prefix) && n.ends_with(".bak")))
        .unwrap_or_else(|| dir.join("MISSING.bak"))
}
