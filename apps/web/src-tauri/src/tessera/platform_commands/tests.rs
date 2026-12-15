use super::*;
use std::time::{SystemTime, UNIX_EPOCH};

#[test]
fn parallel_write_atomic_private_text_never_corrupts_or_leaks_tmp() {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!(
        "atlas_atomic_text_parallel_{}_{}",
        std::process::id(),
        nanos
    ));
    let target = dir.join("tessera_snapshot.json");
    let handles: Vec<_> = (0..16)
        .map(|i| {
            let p = target.clone();
            std::thread::spawn(move || {
                let payload = format!(
                    "{{\"writer\":{},\"items\":[{}],\"pad\":\"{}\"}}",
                    i,
                    i,
                    "z".repeat(512)
                );
                write_atomic_private_text(&p, &payload).expect("write_atomic_private_text");
            })
        })
        .collect();
    for h in handles {
        h.join().expect("join");
    }
    let raw = fs::read_to_string(&target).expect("read target");
    let parsed: serde_json::Value = serde_json::from_str(&raw).expect("valid json");
    assert!(parsed.get("writer").is_some());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(&target).expect("meta").permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
    }
    let leftover: Vec<_> = fs::read_dir(&dir)
        .expect("read_dir")
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
        .collect();
    assert!(leftover.is_empty(), "leftover tmp files: {:?}", leftover);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn open_external_url_rejects_non_http_and_control_chars() {
    assert!(is_valid_http_url("https://example.com/path?a=1"));
    assert!(is_valid_http_url("http://localhost:5173"));
    assert!(!is_valid_http_url("javascript:alert(1)"));
    assert!(!is_valid_http_url("file:///etc/passwd"));
    assert!(!is_valid_http_url("data:text/html,<script>alert(1)</script>"));
    assert!(!is_valid_http_url("https://example.com\nxdg-open"));
    assert!(open_external_url("javascript:alert(1)".to_string()).is_err());
    assert!(open_external_url("file:///etc/passwd".to_string()).is_err());
}
