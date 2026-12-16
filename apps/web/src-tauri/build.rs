use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

fn parse_dotenv(path: &Path) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let Ok(raw) = fs::read_to_string(path) else {
        return map;
    };
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if let Some((k, v)) = trimmed.split_once('=') {
            let key = k.trim().to_string();
            let mut val = v.trim().to_string();
            if ((val.starts_with('"') && val.ends_with('"'))
                || (val.starts_with('\'') && val.ends_with('\'')))
                && val.len() >= 2
            {
                val = val[1..val.len() - 1].to_string();
            }
            map.insert(key, val);
        }
    }
    map
}

fn extract_json_str(raw: &str, key: &str) -> Option<String> {
    let needle = format!("\"{}\"", key);
    let idx = raw.find(&needle)?;
    let after = &raw[idx + needle.len()..];
    let colon = after.find(':')?;
    let val_part = after[colon + 1..].trim_start();
    if !val_part.starts_with('"') {
        return None;
    }
    let rest = &val_part[1..];
    let mut out = String::new();
    let mut escaped = false;
    for ch in rest.chars() {
        if escaped {
            out.push(ch);
            escaped = false;
        } else if ch == '\\' {
            escaped = true;
        } else if ch == '"' {
            return Some(out);
        } else {
            out.push(ch);
        }
    }
    None
}

fn has_loopback_redirect_uri(raw: &str) -> bool {
    let Some(idx) = raw.find("\"redirect_uris\"") else {
        return false;
    };
    let after = &raw[idx + "\"redirect_uris\"".len()..];
    let Some(colon) = after.find(':') else {
        return false;
    };
    let val_part = after[colon + 1..].trim_start();
    if !val_part.starts_with('[') {
        return false;
    }
    let mut in_str = false;
    let mut escaped = false;
    let mut end_idx = None;
    for (i, ch) in val_part.char_indices() {
        if in_str {
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_str = false;
            }
        } else if ch == '"' {
            in_str = true;
        } else if ch == ']' {
            end_idx = Some(i);
            break;
        }
    }
    let Some(end) = end_idx else {
        return false;
    };
    let lower = val_part[..=end].to_ascii_lowercase();
    lower.contains("http://localhost")
        || lower.contains("http://127.0.0.1")
        || lower.contains("http://[::1]")
}

fn read_oauth_json(path: &Path) -> Option<(String, String, String, bool)> {
    let raw = fs::read_to_string(path).ok()?;
    let cid = extract_json_str(&raw, "client_id")?.trim().to_string();
    if cid.is_empty() {
        return None;
    }
    let secret = extract_json_str(&raw, "client_secret")
        .unwrap_or_default()
        .trim()
        .to_string();
    let token_uri = extract_json_str(&raw, "token_uri")
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "https://oauth2.googleapis.com/token".to_string());
    let supports_loopback = has_loopback_redirect_uri(&raw);
    Some((cid, secret, token_uri, supports_loopback))
}

fn parse_bool_flag(val: Option<&str>) -> bool {
    matches!(
        val.map(|s| s.trim().to_ascii_lowercase()).as_deref(),
        Some("1" | "true" | "yes")
    )
}

fn resolve_oauth_for_build() -> (String, String, String, bool) {
    let env_vars = [
        ("LOREWEFT_GOOGLE_CLIENT_ID", "LOREWEFT_GOOGLE_CLIENT_SECRET", "LOREWEFT_GOOGLE_TOKEN_URI", "LOREWEFT_GOOGLE_SUPPORTS_LOOPBACK"),
        ("TESSERA_GOOGLE_CLIENT_ID", "TESSERA_GOOGLE_CLIENT_SECRET", "TESSERA_GOOGLE_TOKEN_URI", "TESSERA_GOOGLE_SUPPORTS_LOOPBACK"),
    ];

    for (id_k, sec_k, uri_k, lb_k) in env_vars {
        if let Ok(cid) = std::env::var(id_k) {
            if !cid.trim().is_empty() {
                let sec = std::env::var(sec_k).unwrap_or_default();
                let uri = std::env::var(uri_k)
                    .ok()
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| "https://oauth2.googleapis.com/token".to_string());
                let lb = parse_bool_flag(std::env::var(lb_k).ok().as_deref());
                return (cid.trim().to_string(), sec.trim().to_string(), uri, lb);
            }
        }
    }

    let root_env = PathBuf::from("../../../.env");
    println!("cargo:rerun-if-changed=../../../.env");
    let dotenv = parse_dotenv(&root_env);
    for (id_k, sec_k, uri_k, lb_k) in env_vars {
        if let Some(cid) = dotenv.get(id_k).filter(|v| !v.trim().is_empty()) {
            let sec = dotenv.get(sec_k).cloned().unwrap_or_default();
            let uri = dotenv
                .get(uri_k)
                .filter(|v| !v.trim().is_empty())
                .cloned()
                .unwrap_or_else(|| "https://oauth2.googleapis.com/token".to_string());
            let lb = parse_bool_flag(dotenv.get(lb_k).map(|s| s.as_str()));
            return (cid.trim().to_string(), sec.trim().to_string(), uri, lb);
        }
    }

    if let Ok(home) = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")) {
        let candidates = [
            PathBuf::from(&home).join(".config/tessera-atlas/google_oauth.json"),
            PathBuf::from(&home).join(".config/loreweft/google_oauth.json"),
            PathBuf::from(&home).join(".config/tessera-flow/google_oauth.json"),
        ];
        for path in candidates {
            println!("cargo:rerun-if-changed={}", path.display());
            if let Some(res) = read_oauth_json(&path) {
                return res;
            }
        }
    }

    (
        String::new(),
        String::new(),
        "https://oauth2.googleapis.com/token".to_string(),
        false,
    )
}

fn main() {
    println!("cargo:rerun-if-env-changed=LOREWEFT_GOOGLE_CLIENT_ID");
    println!("cargo:rerun-if-env-changed=LOREWEFT_GOOGLE_CLIENT_SECRET");
    println!("cargo:rerun-if-env-changed=LOREWEFT_GOOGLE_SUPPORTS_LOOPBACK");
    println!("cargo:rerun-if-env-changed=TESSERA_GOOGLE_CLIENT_ID");
    println!("cargo:rerun-if-env-changed=TESSERA_GOOGLE_CLIENT_SECRET");
    println!("cargo:rerun-if-env-changed=TESSERA_GOOGLE_SUPPORTS_LOOPBACK");

    let (cid, secret, token_uri, supports_loopback) = resolve_oauth_for_build();
    if !cid.is_empty() {
        println!("cargo:rustc-env=LOREWEFT_EMBEDDED_GOOGLE_CLIENT_ID={}", cid);
        // Google OAuth 2.0 Device Flow (TVs and Limited Input devices) does not support PKCE and
        // strictly requires `client_secret` on `/token` polling and refresh calls. Per Google's
        // OAuth 2.0 documentation for installed/device clients, the client secret is not confidential.
        if !secret.is_empty() {
            println!("cargo:rustc-env=LOREWEFT_EMBEDDED_GOOGLE_CLIENT_SECRET={}", secret);
        }
        println!("cargo:rustc-env=LOREWEFT_EMBEDDED_GOOGLE_TOKEN_URI={}", token_uri);
        println!(
            "cargo:rustc-env=LOREWEFT_EMBEDDED_GOOGLE_SUPPORTS_LOOPBACK={}",
            if supports_loopback { "1" } else { "0" }
        );
    }

    tauri_build::build()
}
