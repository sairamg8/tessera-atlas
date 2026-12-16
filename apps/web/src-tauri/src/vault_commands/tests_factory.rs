use std::fs;
use std::path::PathBuf;

use super::factory_backups::*;
use super::factory_freshen::*;
use crate::vault_state::WorkspaceRecordDto;

fn tmp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("atlas-factory-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d
}

fn record(id: &str, path: &PathBuf) -> WorkspaceRecordDto {
    serde_json::from_value(serde_json::json!({
        "id": id, "name": format!("WS {id}"), "icon": "", "accentColor": "", "storageKind": "local-folder",
        "path": path.to_string_lossy(), "attachmentsDir": "Assets", "pinned": false, "createdAt": 1, "lastOpenedAt": 2,
        "resetAt": 5
    }))
    .unwrap()
}

#[test]
fn stamp_is_utc_date() {
    assert_eq!(backup_stamp(0), "1970-01-01_000000");
    assert_eq!(backup_stamp(1_797_430_215_000), "2026-12-16_141015");
    assert!(valid_backup_id("2026-12-16_141015-2"));
    assert!(!valid_backup_id("../x") && !valid_backup_id("") && !valid_backup_id("a/b"));
}

#[test]
fn frontmatter_stamp_replaces_or_inserts_and_keeps_crlf() {
    let s = stamp_frontmatter("---\nid: a\nupdatedAt: 5\n---\nbody", 99).unwrap();
    assert_eq!(s, "---\nid: a\nupdatedAt: 99\n---\nbody");
    let s = stamp_frontmatter("\u{feff}---\r\nid: a\r\n---\r\nbody", 7).unwrap();
    assert_eq!(s, "\u{feff}---\r\nid: a\r\nupdatedAt: 7\r\n---\r\nbody");
    assert!(stamp_frontmatter("no frontmatter", 1).is_none());
    assert!(stamp_frontmatter("---\nunclosed", 1).is_none());
}

#[test]
fn json_stamp_hits_nested_updated_at_only() {
    let mut v = serde_json::json!({"updatedAt": 1, "boards": [{"updatedAt": 2, "pinUpdatedAt": 3}], "x": "updatedAt"});
    stamp_json(&mut v, 9);
    assert_eq!(v, serde_json::json!({"updatedAt": 9, "boards": [{"updatedAt": 9, "pinUpdatedAt": 3}], "x": "updatedAt"}));
}

#[test]
fn create_list_restore_delete_round_trip() {
    let base = tmp("roundtrip");
    let vault = base.join("vault");
    fs::create_dir_all(vault.join("P1")).unwrap();
    fs::create_dir_all(vault.join(".loreweft")).unwrap();
    fs::write(vault.join("P1/a.md"), "---\nid: a\nupdatedAt: 5\n---\nhello").unwrap();
    fs::write(vault.join(".loreweft/boards.json"), r#"{"updatedAt":5}"#).unwrap();
    let tessera = base.join("tessera_snapshot.json");
    fs::write(&tessera, r#"{"items":[]}"#).unwrap();
    let root = base.join("factory-resets");

    let made = create_backup_in(&root, Some(&tessera), &[record("ws1", &vault)], 1_797_430_215_000).unwrap();
    assert_eq!(made.id, "2026-12-16_141015");
    assert_eq!(made.workspaces[0].notes, 1);
    assert!(made.has_tessera && made.bytes > 0);
    let again = create_backup_in(&root, None, &[], 1_797_430_215_000).unwrap();
    assert_eq!(again.id, "2026-12-16_141015-2");
    assert_eq!(list_backups_in(&root).len(), 2);

    // Reset wipes the vault; restore brings it back stamped "now".
    fs::remove_dir_all(&vault).unwrap();
    let (records, snap) = restore_backup_in(&root, &made.id, 777).unwrap();
    assert_eq!(fs::read_to_string(vault.join("P1/a.md")).unwrap(), "---\nid: a\nupdatedAt: 777\n---\nhello");
    assert!(fs::read_to_string(vault.join(".loreweft/boards.json")).unwrap().contains("777"));
    assert_eq!(records[0].updated_at, Some(777));
    assert_eq!(records[0].reset_at, Some(5));
    assert_eq!(snap.as_deref(), Some(r#"{"items":[]}"#));

    assert!(delete_backup_in(&root, "../vault").is_err());
    delete_backup_in(&root, &made.id).unwrap();
    assert_eq!(list_backups_in(&root).len(), 1);
    assert!(vault.join("P1/a.md").is_file(), "delete never touches live files");
    let _ = fs::remove_dir_all(&base);
}

#[test]
fn backup_folder_inside_vault_is_not_copied_into_itself() {
    let base = tmp("nested");
    fs::write(base.join("n.md"), "x").unwrap();
    let root = base.join("factory-resets");
    let made = create_backup_in(&root, None, &[record("ws", &base)], 1_000).unwrap();
    assert!(!root.join(&made.id).join("wiki/ws/factory-resets").exists());
    let _ = fs::remove_dir_all(&base);
}
