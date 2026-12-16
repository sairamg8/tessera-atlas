use super::*;

#[test]
fn parses_installed_web_and_flat_oauth_credentials() {
    let installed = r#"{"installed":{"client_id":"cid-1","client_secret":"sec-1"}}"#;
    let parsed_i = parse_oauth_creds_json(installed, "test", true).expect("installed valid");
    assert_eq!(parsed_i.client_id, "cid-1");
    assert_eq!(parsed_i.client_secret, "sec-1");
    assert_eq!(parsed_i.token_uri, GOOGLE_TOKEN_URI);
    assert!(!parsed_i.supports_loopback_pkce);

    let installed_desktop = r#"{"installed":{"client_id":"cid-d","client_secret":"sec-d","redirect_uris":["http://localhost"]}}"#;
    let parsed_d =
        parse_oauth_creds_json(installed_desktop, "test", true).expect("desktop valid");
    assert!(parsed_d.supports_loopback_pkce);

    let web = r#"{"web":{"client_id":"cid-2","client_secret":"sec-2","token_uri":"https://example.com/tok"}}"#;
    let parsed_w = parse_oauth_creds_json(web, "test", true).expect("web valid");
    assert_eq!(parsed_w.token_uri, "https://example.com/tok");
    assert!(!parsed_w.supports_loopback_pkce);

    let flat_no_sec = r#"{"client_id":"cid-3"}"#;
    assert!(parse_oauth_creds_json(flat_no_sec, "test", true).is_none());
    assert!(parse_oauth_creds_json(flat_no_sec, "test", false).is_some());

    let insecure_uri = r#"{"client_id":"cid-4","client_secret":"sec-4","token_uri":"http://insecure.local/tok"}"#;
    assert!(parse_oauth_creds_json(insecure_uri, "test", true).is_none());
}

#[test]
fn stored_tokens_deserializes_legacy_tessera_and_loreweft_shapes() {
    let legacy_tessera = r#"{"refresh_token":"rt-123","email":"a@b.com","updatedAt":42}"#;
    let parsed_t: StoredTokens = serde_json::from_str(legacy_tessera).expect("legacy tessera");
    assert_eq!(parsed_t.access_token, "");
    assert_eq!(parsed_t.refresh_token.as_deref(), Some("rt-123"));
    assert_eq!(parsed_t.email.as_deref(), Some("a@b.com"));
    assert_eq!(parsed_t.updated_at, 42);

    let legacy_lore = r#"{"access_token":"at-1","refresh_token":"rt-2","expires_at_ms":999}"#;
    let parsed_l: StoredTokens = serde_json::from_str(legacy_lore).expect("legacy loreweft");
    assert_eq!(parsed_l.access_token, "at-1");
    assert_eq!(parsed_l.refresh_token.as_deref(), Some("rt-2"));
    assert_eq!(parsed_l.expires_at_ms, 999);
    assert_eq!(parsed_l.email, None);
}

#[test]
fn atlas_paths_are_isolated_from_standalone_loreweft_and_tessera_flow() {
    let oauth_path = atlas_oauth_path().expect("atlas oauth path");
    let tokens_path = atlas_tokens_path().expect("atlas tokens path");
    assert!(oauth_path.ends_with(Path::new("tessera-atlas").join("google_oauth.json")));
    assert!(tokens_path.ends_with(Path::new("tessera-atlas").join("google_tokens.json")));
    assert_eq!(loreweft_config_dir().unwrap(), atlas_config_dir().unwrap());
    assert_eq!(loreweft_oauth_path().unwrap(), oauth_path);
    assert_eq!(loreweft_tokens_path().unwrap(), tokens_path);
    assert_eq!(tessera_tokens_path(), tokens_path);
}

#[test]
fn parallel_write_private_file_never_corrupts_or_leaks_tmp() {
    let dir = std::env::temp_dir().join(format!(
        "atlas_private_file_parallel_{}_{}",
        std::process::id(),
        unix_now_ms()
    ));
    let target = dir.join("tokens.json");
    let handles: Vec<_> = (0..16)
        .map(|i| {
            let p = target.clone();
            std::thread::spawn(move || {
                let body = format!(
                    "{{\"access_token\":\"tok-{}\",\"pad\":\"{}\"}}",
                    i,
                    "a".repeat(256)
                );
                write_private_file(&p, &body).expect("write_private_file");
            })
        })
        .collect();
    for h in handles {
        h.join().expect("join");
    }
    let raw = fs::read_to_string(&target).expect("read target");
    let parsed: serde_json::Value = serde_json::from_str(&raw).expect("valid json");
    assert!(parsed.get("access_token").is_some());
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
fn embedded_device_flow_oauth_includes_client_secret_when_built_with_creds() {
    if let Some(cid) = option_env!("LOREWEFT_EMBEDDED_GOOGLE_CLIENT_ID") {
        let supports_loopback = matches!(
            option_env!("LOREWEFT_EMBEDDED_GOOGLE_SUPPORTS_LOOPBACK"),
            Some("1" | "true")
        );
        if !cid.trim().is_empty() && !supports_loopback {
            let secret = option_env!("LOREWEFT_EMBEDDED_GOOGLE_CLIENT_SECRET").unwrap_or("");
            assert!(
                !secret.trim().is_empty(),
                "Embedded Device Flow OAuth client must include client_secret or Google /token polling fails with invalid_request"
            );
        }
    }
}

#[test]
fn b08_keyring_is_off_in_tests_and_token_parsing_rejects_empty() {
    assert!(!super::keyring_store::keyring_enabled(), "tests must never touch the real OS keyring");
    assert!(super::tokens::parse_tokens(r#"{"access_token":"","refresh_token":""}"#).is_none());
    let tok = super::tokens::parse_tokens(r#"{"access_token":"a","refresh_token":"r","expires_at_ms":5}"#)
        .expect("valid tokens");
    assert_eq!(tok.refresh_token.as_deref(), Some("r"));
    assert_eq!(token_storage_kind(false), "none");
}
