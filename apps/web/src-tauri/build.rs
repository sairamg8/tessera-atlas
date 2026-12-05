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

fn read_oauth_json(path: &Path) -> Option<(String, String, String)> {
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
    Some((cid, secret, token_uri))
}

fn resolve_oauth_for_build() -> (String, String, String) {
    let env_vars = [
        ("LOREWEFT_GOOGLE_CLIENT_ID", "LOREWEFT_GOOGLE_CLIENT_SECRET", "LOREWEFT_GOOGLE_TOKEN_URI"),
        ("TESSERA_GOOGLE_CLIENT_ID", "TESSERA_GOOGLE_CLIENT_SECRET", "TESSERA_GOOGLE_TOKEN_URI"),
    ];

    for (id_k, sec_k, uri_k) in env_vars {
        if let Ok(cid) = std::env::var(id_k) {
            if !cid.trim().is_empty() {
                let sec = std::env::var(sec_k).unwrap_or_default();
                let uri = std::env::var(uri_k)
                    .ok()
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| "https://oauth2.googleapis.com/token".to_string());
                return (cid.trim().to_string(), sec.trim().to_string(), uri);
            }
        }
    }

    let root_env = PathBuf::from("../../../.env");
    println!("cargo:rerun-if-changed=../../../.env");
    let dotenv = parse_dotenv(&root_env);
    for (id_k, sec_k, uri_k) in env_vars {
        if let Some(cid) = dotenv.get(id_k).filter(|v| !v.trim().is_empty()) {
            let sec = dotenv.get(sec_k).cloned().unwrap_or_default();
            let uri = dotenv
                .get(uri_k)
                .filter(|v| !v.trim().is_empty())
                .cloned()
                .unwrap_or_else(|| "https://oauth2.googleapis.com/token".to_string());
            return (cid.trim().to_string(), sec.trim().to_string(), uri);
        }
    }

    if let Ok(home) = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")) {
        let candidates = [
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
    )
}

fn main() {
    println!("cargo:rerun-if-env-changed=LOREWEFT_GOOGLE_CLIENT_ID");
    println!("cargo:rerun-if-env-changed=LOREWEFT_GOOGLE_CLIENT_SECRET");
    println!("cargo:rerun-if-env-changed=TESSERA_GOOGLE_CLIENT_ID");
    println!("cargo:rerun-if-env-changed=TESSERA_GOOGLE_CLIENT_SECRET");

    let (cid, secret, token_uri) = resolve_oauth_for_build();
    if !cid.is_empty() {
        println!("cargo:rustc-env=LOREWEFT_EMBEDDED_GOOGLE_CLIENT_ID={}", cid);
        println!("cargo:rustc-env=LOREWEFT_EMBEDDED_GOOGLE_CLIENT_SECRET={}", secret);
        println!("cargo:rustc-env=LOREWEFT_EMBEDDED_GOOGLE_TOKEN_URI={}", token_uri);
    }

    tauri_build::build()
}
