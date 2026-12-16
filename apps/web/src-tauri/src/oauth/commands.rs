use super::desktop_flow::sign_in_desktop_pkce;
use super::http::{poll_device_flow, refresh_access_token, start_device_flow, GOOGLE_AUTH_URI};
use super::storage::{
    clear_tokens, load_tokens, loreweft_oauth_path, parse_oauth_creds_json, resolve_oauth_config,
    tessera_creds_path, unix_now_ms, write_private_file, GOOGLE_TOKEN_URI,
};
use super::types::{
    DeviceCodePrompt, DeviceFlowPollDto, DeviceFlowStartDto, DevicePollResult,
    GoogleOAuthStatusDto, LocalOAuthStatus, OAuthTokenResult,
};
use std::fs;

fn hint_client_id(cid: &str) -> String {
    // B-29: slice by chars, not bytes (a non-ASCII id would panic on a byte boundary).
    let chars: Vec<char> = cid.chars().collect();
    if chars.len() <= 18 {
        cid.to_string()
    } else {
        let head: String = chars[..10].iter().collect();
        let tail: String = chars[chars.len() - 8..].iter().collect();
        format!("{}…{}", head, tail)
    }
}

#[tauri::command]
pub fn oauth_google_status() -> GoogleOAuthStatusDto {
    let cfg = resolve_oauth_config();
    let tokens = load_tokens();
    let connected = tokens
        .as_ref()
        .map(|t| {
            let has_refresh = t
                .refresh_token
                .as_deref()
                .map(|rt| !rt.is_empty())
                .unwrap_or(false);
            let has_valid_access = !t.access_token.is_empty() && t.expires_at_ms > unix_now_ms() + 30_000;
            has_refresh || has_valid_access
        })
        .unwrap_or(false);

    GoogleOAuthStatusDto {
        configured: cfg.is_some(),
        connected,
        supports_loopback_pkce: cfg.as_ref().map(|c| c.supports_loopback_pkce).unwrap_or(false),
        config_source: cfg.as_ref().map(|c| c.source.clone()),
        client_id_hint: cfg.as_ref().map(|c| hint_client_id(&c.client_id)),
        expires_at_ms: tokens.as_ref().map(|t| t.expires_at_ms),
        token_storage: super::storage::token_storage_kind(tokens.is_some()).to_string(),
        email: tokens.and_then(|t| t.email),
    }
}

#[tauri::command]
pub fn oauth_google_save_config(client_id: String, client_secret: String) -> Result<(), String> {
    let cid = client_id.trim();
    if cid.is_empty() {
        return Err("Google OAuth Client ID is required.".to_string());
    }
    let payload = serde_json::json!({
        "installed": {
            "client_id": cid,
            "client_secret": client_secret.trim(),
            "auth_uri": GOOGLE_AUTH_URI,
            "token_uri": GOOGLE_TOKEN_URI
        }
    });
    let path = loreweft_oauth_path()?;
    let content = serde_json::to_string_pretty(&payload)
        .map_err(|e| format!("Serialize config failed: {}", e))?;
    write_private_file(&path, &content)
}

#[tauri::command]
pub async fn oauth_google_disconnect() -> Result<(), String> {
    super::http::revoke_stored_token().await;
    clear_tokens()
}

#[tauri::command]
pub async fn oauth_google_sign_in() -> Result<String, String> {
    sign_in_desktop_pkce().await
}

#[tauri::command]
pub async fn oauth_google_access_token(force_refresh: Option<bool>) -> Result<String, String> {
    let tokens = load_tokens().ok_or_else(|| {
        "Not signed in to Google Drive. Click 'Sign in with Google' first.".to_string()
    })?;

    if !force_refresh.unwrap_or(false)
        && !tokens.access_token.is_empty()
        && tokens.expires_at_ms > unix_now_ms() + 60_000
    {
        return Ok(tokens.access_token);
    }

    let refresh_token = tokens.refresh_token.clone().ok_or_else(|| {
        "Google Drive session expired and no refresh token is available. Please sign in again."
            .to_string()
    })?;
    let cfg = resolve_oauth_config()
        .ok_or_else(|| "Google OAuth client configuration missing.".to_string())?;

    let (access_token, _, _) = refresh_access_token(&cfg, &refresh_token, tokens.email).await?;
    Ok(access_token)
}

#[tauri::command]
pub async fn oauth_google_device_start() -> Result<DeviceFlowStartDto, String> {
    let cfg = resolve_oauth_config()
        .ok_or_else(|| "Google OAuth client is not configured.".to_string())?;
    start_device_flow(&cfg).await
}

#[tauri::command]
pub async fn oauth_google_device_poll(device_code: String) -> Result<DeviceFlowPollDto, String> {
    let cfg = match resolve_oauth_config() {
        Some(c) => c,
        None => {
            return Ok(DeviceFlowPollDto {
                status: "error".to_string(),
                access_token: None,
                error: Some("Google OAuth credentials missing".to_string()),
            });
        }
    };
    let res = poll_device_flow(&cfg, &device_code, true).await?;
    Ok(DeviceFlowPollDto {
        status: res.status,
        access_token: res.access_token,
        error: res.error,
    })
}

#[tauri::command]
pub fn tessera_oauth_google_status() -> LocalOAuthStatus {
    let creds = resolve_oauth_config();
    let saved = load_tokens();
    let has_valid_session = saved
        .as_ref()
        .map(|t| {
            let has_refresh = t
                .refresh_token
                .as_deref()
                .map(|rt| !rt.is_empty())
                .unwrap_or(false);
            let has_valid_access =
                !t.access_token.is_empty() && t.expires_at_ms > unix_now_ms() + 30_000;
            has_refresh || has_valid_access
        })
        .unwrap_or(false);
    LocalOAuthStatus {
        configured: creds.is_some(),
        client_id: creds.map(|c| c.client_id),
        has_refresh_token: has_valid_session,
        email: saved.and_then(|t| t.email),
    }
}

#[tauri::command]
pub fn tessera_oauth_save_config(json_text: String) -> Result<LocalOAuthStatus, String> {
    if parse_oauth_creds_json(&json_text, "custom", false).is_none() {
        return Err(
            "Invalid Google OAuth JSON (expected installed/web credentials with a valid client_id)"
                .to_string(),
        );
    }
    write_private_file(&tessera_creds_path(), &json_text)?;
    Ok(tessera_oauth_google_status())
}

#[tauri::command]
pub fn tessera_oauth_clear_config() -> LocalOAuthStatus {
    let path = tessera_creds_path();
    // B-29: never delete a file the user pointed TESSERA_GOOGLE_OAUTH_PATH at; only our own config file.
    let env_override = std::env::var("TESSERA_GOOGLE_OAUTH_PATH").is_ok_and(|v| !v.trim().is_empty());
    if !env_override && path.exists() {
        let _ = fs::remove_file(path);
    }
    let _ = clear_tokens();
    tessera_oauth_google_status()
}

#[tauri::command]
pub async fn tessera_oauth_google_disconnect() {
    super::http::revoke_stored_token().await;
    let _ = clear_tokens();
}

#[tauri::command]
pub async fn tessera_oauth_google_device_start() -> Result<DeviceCodePrompt, String> {
    let cfg = resolve_oauth_config().ok_or_else(|| {
        format!(
            "Google OAuth JSON not found at {}",
            tessera_creds_path().to_string_lossy()
        )
    })?;
    let res = start_device_flow(&cfg).await?;
    Ok(DeviceCodePrompt {
        device_code: res.device_code,
        user_code: res.user_code,
        verification_url: res.verification_url,
        expires_in: res.expires_in,
        interval: res.interval,
    })
}

#[tauri::command]
pub async fn tessera_oauth_google_device_poll(
    device_code: String,
) -> Result<DevicePollResult, String> {
    let cfg = match resolve_oauth_config() {
        Some(c) => c,
        None => {
            return Ok(DevicePollResult {
                status: "error".to_string(),
                access_token: None,
                expires_at: None,
                email: None,
                error: Some("OAuth credentials missing".to_string()),
            });
        }
    };
    poll_device_flow(&cfg, &device_code, true).await
}

#[tauri::command]
pub async fn tessera_oauth_google_token(
    force_refresh: Option<bool>,
) -> Result<OAuthTokenResult, String> {
    let saved = load_tokens().ok_or_else(|| "Not signed in to Google Drive".to_string())?;
    if !force_refresh.unwrap_or(false)
        && !saved.access_token.is_empty()
        && saved.expires_at_ms > unix_now_ms() + 60_000
    {
        return Ok(OAuthTokenResult {
            access_token: saved.access_token,
            expires_at: saved.expires_at_ms,
            email: saved.email,
        });
    }
    let cfg = resolve_oauth_config()
        .ok_or_else(|| "Not signed in to Google Drive".to_string())?;
    let refresh_token = saved
        .refresh_token
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Not signed in to Google Drive".to_string())?;

    let (access_token, expires_at, email) =
        refresh_access_token(&cfg, &refresh_token, saved.email).await?;
    Ok(OAuthTokenResult {
        access_token,
        expires_at,
        email,
    })
}
