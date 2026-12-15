use super::*;
use std::collections::BTreeMap;
use std::time::UNIX_EPOCH;

fn make_temp_vault_dir(label: &str) -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!(
        "tessera_atlas_lib_test_{}_{}_{}",
        label,
        std::process::id(),
        nanos
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("create temp vault dir");
    dir
}

#[test]
fn workspace_record_dto_preserves_deleted_notes_reset_at_and_legacy_json() {
    let legacy_json = r##"{
        "id": "ws_default",
        "name": "Personal Lore",
        "icon": "🧭",
        "accentColor": "#d49b54",
        "storageKind": "local-folder",
        "path": "/tmp/vault",
        "attachmentsDir": "Assets",
        "pinned": true,
        "createdAt": 1000,
        "lastOpenedAt": 2000
    }"##;
    let legacy: WorkspaceRecordDto =
        serde_json::from_str(legacy_json).expect("deserialize legacy WorkspaceRecordDto");
    assert_eq!(legacy.last_synced_at, None);
    assert_eq!(legacy.deleted_notes, None);
    assert_eq!(legacy.reset_at, None);

    let mut deleted = BTreeMap::new();
    deleted.insert("note_1".to_string(), 5000);
    deleted.insert("note_2".to_string(), 6000);
    let full = WorkspaceRecordDto {
        last_synced_at: Some(4500),
        deleted_notes: Some(deleted.clone()),
        reset_at: Some(6001),
        ..legacy
    };
    let serialized = serde_json::to_string(&full).expect("serialize WorkspaceRecordDto");
    let round_trip: WorkspaceRecordDto =
        serde_json::from_str(&serialized).expect("deserialize full WorkspaceRecordDto");
    assert_eq!(round_trip.last_synced_at, Some(4500));
    assert_eq!(round_trip.deleted_notes, Some(deleted));
    assert_eq!(round_trip.reset_at, Some(6001));
}

#[test]
fn attachment_pins_persist_across_vault_open_and_list() {
    let dir = make_temp_vault_dir("att_pins");
    let dir_str = dir.to_string_lossy().to_string();
    let vault = Vault::create(&dir).expect("open vault");
    crate::vault_state::allow_vault_root(&dir);
    let saved = save_attachment(&vault, "Assets", "diagram.png", b"png-bytes-123")
        .expect("save attachment");

    let meta_json = format!(
        r#"{{
            "{}": {{ "pinned": true, "pinUpdatedAt": 1700000000123 }}
        }}"#,
        saved.rel_path
    );
    vault_save_attachments_meta(dir_str.clone(), meta_json).expect("save attachments meta");

    let listed = vault_list_attachments(dir_str.clone(), "Assets".to_string())
        .expect("list attachments");
    assert_eq!(listed.len(), 1);
    assert!(listed[0].pinned);
    assert_eq!(listed[0].pin_updated_at, Some(1700000000123));

    let snap = vault_open(dir_str.clone(), Some("Assets".to_string())).expect("vault_open");
    assert_eq!(snap.attachments.len(), 1);
    assert!(snap.attachments[0].pinned);
    assert_eq!(snap.attachments[0].pin_updated_at, Some(1700000000123));

    let unpinned_json = format!(
        r#"{{
            "{}": {{ "pinned": false, "pinUpdatedAt": 1700000000999 }}
        }}"#,
        saved.rel_path
    );
    vault_save_attachments_meta(dir_str.clone(), unpinned_json)
        .expect("save unpinned meta");
    let listed_after =
        vault_list_attachments(dir_str, "Assets".to_string()).expect("list after unpin");
    assert!(!listed_after[0].pinned);
    assert_eq!(listed_after[0].pin_updated_at, Some(1700000000999));

    let _ = fs::remove_dir_all(&dir);
}
