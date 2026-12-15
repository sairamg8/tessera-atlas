use super::http::{exchange_auth_code, DRIVE_DESKTOP_SCOPES, GOOGLE_AUTH_URI};
use super::storage::resolve_oauth_config;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::TcpListener;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::process::Command;
use std::time::{Duration, SystemTime};

fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn random_urlsafe(num_bytes: usize) -> Result<String, String> {
    let mut buf = vec![0u8; num_bytes];
    getrandom::fill(&mut buf).map_err(|e| format!("RNG error: {}", e))?;
    Ok(URL_SAFE_NO_PAD.encode(&buf))
}

fn url_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 16);
    for b in input.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => {
                out.push_str(&format!("%{:02X}", b));
            }
        }
    }
    out
}

fn url_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex_str) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex_str, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn parse_query_params(target: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let query = match target.split_once('?') {
        Some((_, q)) => q,
        None => return map,
    };
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            map.insert(url_decode(k), url_decode(v));
        }
    }
    map
}

fn open_browser(url: &str) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    let status = Command::new("xdg-open").arg(url).spawn();
    #[cfg(target_os = "macos")]
    let status = Command::new("open").arg(url).spawn();
    #[cfg(target_os = "windows")]
    // B-24: `cmd /C start` treats `&` in the OAuth URL as a command separator; use the URL handler directly.
    let status = Command::new("rundll32").args(["url.dll,FileProtocolHandler", url]).spawn();

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = url;
        return Err(
            "Native mobile OAuth browser launch is not wired yet — use Manual Token or Encrypted Backup in Sync settings."
                .to_string(),
        );
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    status
        .map(crate::vault_state::reap_child)
        .map_err(|e| format!("Failed to open browser: {}", e))
}

fn wait_for_loopback_code(
    listener: TcpListener,
    expected_state: &str,
    timeout: Duration,
) -> Result<String, String> {
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("Listener config error: {}", e))?;

    let deadline = SystemTime::now() + timeout;
    loop {
        if SystemTime::now() > deadline {
            return Err("Google sign-in timed out (3 minutes). Please try again.".to_string());
        }
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                let first_line = req.lines().next().unwrap_or("");
                let target = first_line.split_whitespace().nth(1).unwrap_or("/");

                if !target.starts_with("/callback") {
                    let resp = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = stream.write_all(resp.as_bytes());
                    continue;
                }

                let params = parse_query_params(target);
                // B-29: ignore requests with a wrong/missing state instead of aborting the sign-in.
                if params.get("state").map(|s| s.as_str()) != Some(expected_state) {
                    let html = "<!doctype html><html><body style=\"font-family:system-ui;padding:40px\"><h2>Invalid OAuth state</h2><p>Please retry from Tessera Atlas.</p></body></html>";
                    let resp = format!(
                        "HTTP/1.1 400 Bad Request\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        html.len(),
                        html
                    );
                    let _ = stream.write_all(resp.as_bytes());
                    continue;
                }
                if let Some(err) = params.get("error") {
                    let safe_err = escape_html(err);
                    let html = format!(
                        "<!doctype html><html><body style=\"font-family:system-ui;background:#1b1816;color:#dfd7ca;display:grid;place-items:center;height:100vh;margin:0\"><div style=\"text-align:center\"><h2>Sign-in cancelled</h2><p>{}</p><p>You may close this window.</p></div></body></html>",
                        safe_err
                    );
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        html.len(),
                        html
                    );
                    let _ = stream.write_all(resp.as_bytes());
                    return Err(format!("Google OAuth denied: {}", err));
                }

                let state_ok = params.get("state").map(|s| s.as_str()) == Some(expected_state);
                let code = params.get("code").cloned();

                if !state_ok || code.is_none() {
                    let html = "<!doctype html><html><body style=\"font-family:system-ui;padding:40px\"><h2>Invalid OAuth state</h2><p>Please retry from Tessera Atlas.</p></body></html>";
                    let resp = format!(
                        "HTTP/1.1 400 Bad Request\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        html.len(),
                        html
                    );
                    let _ = stream.write_all(resp.as_bytes());
                    return Err("OAuth state verification failed.".to_string());
                }

                let html = "<!doctype html><html><body style=\"font-family:system-ui;background:#1b1816;color:#dfd7ca;display:grid;place-items:center;height:100vh;margin:0\"><div style=\"text-align:center;max-width:420px;padding:24px;border:1px solid #332d28;border-radius:14px;background:#231f1c\"><h2 style=\"color:#d49b54;margin-top:0\">Tessera Atlas Connected</h2><p>Google Drive authorization succeeded. You can close this tab and return to Tessera Atlas.</p></div></body></html>";
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    html.len(),
                    html
                );
                let _ = stream.write_all(resp.as_bytes());
                return Ok(code.unwrap());
            }
            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(80));
            }
            Err(e) => return Err(format!("Loopback listener error: {}", e)),
        }
    }
}

pub(crate) async fn sign_in_desktop_pkce() -> Result<String, String> {
    let cfg = resolve_oauth_config().ok_or_else(|| {
        "No Google OAuth client configured. Save your Client ID or place google_oauth.json in ~/.config/tessera-atlas/."
            .to_string()
    })?;
    if !cfg.supports_loopback_pkce {
        return Err(
            "Configured Google OAuth client is a Device Flow client (no localhost redirect_uris). Use Device Flow sign-in instead."
                .to_string(),
        );
    }

    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Failed to bind local OAuth callback port: {}", e))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read callback port: {}", e))?
        .port();
    let redirect_uri = format!("http://127.0.0.1:{}/callback", port);

    let code_verifier = random_urlsafe(48)?;
    let challenge_hash = Sha256::digest(code_verifier.as_bytes());
    let code_challenge = URL_SAFE_NO_PAD.encode(challenge_hash);
    let state = random_urlsafe(24)?;

    let auth_url = format!(
        "{}?client_id={}&redirect_uri={}&response_type=code&scope={}&access_type=offline&prompt=consent&code_challenge={}&code_challenge_method=S256&state={}",
        GOOGLE_AUTH_URI,
        url_encode(&cfg.client_id),
        url_encode(&redirect_uri),
        url_encode(DRIVE_DESKTOP_SCOPES),
        url_encode(&code_challenge),
        url_encode(&state)
    );

    open_browser(&auth_url)?;

    let expected_state = state.clone();
    let auth_code = tauri::async_runtime::spawn_blocking(move || {
        wait_for_loopback_code(listener, &expected_state, Duration::from_secs(180))
    })
    .await
    .map_err(|e| format!("OAuth task join error: {}", e))??;

    exchange_auth_code(&cfg, auth_code, redirect_uri, code_verifier).await
}
