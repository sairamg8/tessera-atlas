use super::{oauth_storage::*, oauth_types::*};
use std::{fs, sync::OnceLock, time::Duration};

const DEVICE_SCOPES: &str = "https://www.googleapis.com/auth/drive.file email profile";

static HTTP_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
static REFRESH_LOCK: OnceLock<tauri::async_runtime::Mutex<()>> = OnceLock::new();

fn refresh_lock() -> &'static tauri::async_runtime::Mutex<()> {
    REFRESH_LOCK.get_or_init(|| tauri::async_runtime::Mutex::new(()))
}

fn http_client() -> &'static reqwest::Client {
    HTTP_CLIENT.get_or_init(|| {
        let mut root_store = rustls::RootCertStore::empty();
        root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        let tls = rustls::ClientConfig::builder()
            .with_root_certificates(root_store)
            .with_no_client_auth();
        reqwest::Client::builder()
            .tls_backend_preconfigured(tls)
            .timeout(Duration::from_secs(20))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

#[tauri::command]
pub fn tessera_oauth_google_status() -> LocalOAuthStatus {
    let creds = load_oauth_credentials();
    let saved = load_stored_tokens();
    LocalOAuthStatus {
        configured: creds.is_some(),
        client_id: creds.map(|c| c.client_id),
        has_refresh_token: saved
            .as_ref()
            .map(|t| !t.refresh_token.is_empty())
            .unwrap_or(false),
        email: saved.and_then(|t| t.email),
    }
}

#[tauri::command]
pub fn tessera_oauth_save_config(json_text: String) -> Result<LocalOAuthStatus, String> {
    if parse_oauth_creds_json(&json_text).is_none() {
        return Err("Invalid Google OAuth JSON (expected installed/web credentials with client_id and client_secret)".to_string());
    }
    atomic_write_private(&creds_path(), &json_text)?;
    Ok(tessera_oauth_google_status())
}

#[tauri::command]
pub fn tessera_oauth_clear_config() -> LocalOAuthStatus {
    let path = creds_path();
    if path.exists() {
        let _ = fs::remove_file(path);
    }
    clear_stored_tokens();
    tessera_oauth_google_status()
}

#[tauri::command]
pub fn tessera_oauth_google_disconnect() {
    clear_stored_tokens();
}

#[tauri::command]
pub async fn tessera_oauth_google_device_start() -> Result<DeviceCodePrompt, String> {
    let creds = load_oauth_credentials().ok_or_else(|| {
        format!(
            "Google OAuth JSON not found at {}",
            creds_path().to_string_lossy()
        )
    })?;

    let res = http_client()
        .post("https://oauth2.googleapis.com/device/code")
        .form(&[
            ("client_id", creds.client_id.as_str()),
            ("scope", DEVICE_SCOPES),
        ])
        .send()
        .await
        .map_err(|e| format!("Failed to reach Google OAuth: {e}"))?;

    let status_code = res.status();
    let body = res
        .text()
        .await
        .map_err(|e| format!("Failed to read Google OAuth response: {e}"))?;
    let data: GoogleDeviceCodeResponse = serde_json::from_str(&body).map_err(|_| {
        format!(
            "Unexpected Google OAuth response (HTTP {})",
            status_code.as_u16()
        )
    })?;

    match (status_code.is_success(), data.device_code, data.user_code) {
        (true, Some(device_code), Some(user_code)) => Ok(DeviceCodePrompt {
            device_code,
            user_code,
            verification_url: data
                .verification_url
                .unwrap_or_else(|| "https://www.google.com/device".to_string()),
            expires_in: data.expires_in.unwrap_or(1800),
            interval: data.interval.unwrap_or(5),
        }),
        _ => Err(data
            .error_description
            .or(data.error)
            .unwrap_or_else(|| "Failed to start Google sign-in".to_string())),
    }
}

fn device_poll_pending() -> DevicePollResult {
    DevicePollResult {
        status: "pending".to_string(),
        access_token: None,
        expires_at: None,
        email: None,
        error: None,
    }
}

fn device_poll_error(message: impl Into<String>) -> DevicePollResult {
    DevicePollResult {
        status: "error".to_string(),
        access_token: None,
        expires_at: None,
        email: None,
        error: Some(message.into()),
    }
}

#[tauri::command]
pub async fn tessera_oauth_google_device_poll(device_code: String) -> Result<DevicePollResult, String> {
    let creds = match load_oauth_credentials() {
        Some(c) => c,
        None => return Ok(device_poll_error("OAuth credentials missing")),
    };
    if device_code.is_empty() {
        return Ok(device_poll_error("Missing deviceCode"));
    }

    let client = http_client();
    let res = match client
        .post(&creds.token_uri)
        .form(&[
            ("client_id", creds.client_id.as_str()),
            ("client_secret", creds.client_secret.as_str()),
            ("device_code", device_code.as_str()),
            ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
        ])
        .send()
        .await
    {
        Ok(r) => r,
        Err(_) => return Ok(device_poll_pending()),
    };

    let status_code = res.status();
    let body = match res.text().await {
        Ok(b) => b,
        Err(_) => return Ok(device_poll_pending()),
    };
    let data: GoogleTokenResponse = match serde_json::from_str(&body) {
        Ok(d) => d,
        Err(_) => {
            if status_code.is_server_error() {
                return Ok(device_poll_pending());
            }
            return Ok(device_poll_error(format!(
                "Unexpected Google OAuth response (HTTP {})",
                status_code.as_u16()
            )));
        }
    };

    if !status_code.is_success() || data.access_token.is_none() {
        let code = data.error.as_deref().unwrap_or("");
        if code == "authorization_pending" {
            return Ok(device_poll_pending());
        }
        if code == "slow_down" {
            return Ok(DevicePollResult {
                status: "slow_down".to_string(),
                access_token: None,
                expires_at: None,
                email: None,
                error: None,
            });
        }
        if status_code.is_server_error() {
            return Ok(device_poll_pending());
        }
        return Ok(device_poll_error(
            data.error_description
                .or(data.error)
                .unwrap_or_else(|| format!("Sign-in failed (HTTP {})", status_code.as_u16())),
        ));
    }

    let access_token = data.access_token.unwrap_or_default();
    let mut email: Option<String> = None;
    if let Ok(ui_res) = client
        .get("https://www.googleapis.com/oauth2/v2/userinfo")
        .bearer_auth(&access_token)
        .send()
        .await
    {
        if ui_res.status().is_success() {
            if let Ok(ui) = ui_res.json::<GoogleUserInfo>().await {
                email = ui.email;
            }
        }
    }

    let existing = load_stored_tokens();
    let resolved_email = email.or_else(|| existing.as_ref().and_then(|e| e.email.clone()));
    if let Some(refresh_token) = data
        .refresh_token
        .or_else(|| existing.as_ref().map(|e| e.refresh_token.clone()))
    {
        if let Err(err) = save_stored_tokens(&StoredTokens {
            refresh_token,
            email: resolved_email.clone(),
            updated_at: unix_now_ms(),
        }) {
            return Ok(device_poll_error(format!(
                "Google sign-in approved, but failed to persist OAuth tokens: {err}"
            )));
        }
    }

    Ok(DevicePollResult {
        status: "authorized".to_string(),
        access_token: Some(access_token),
        expires_at: Some(unix_now_ms() + data.expires_in.unwrap_or(3600) * 1000),
        email: resolved_email,
        error: None,
    })
}

#[tauri::command]
pub async fn tessera_oauth_google_token() -> Result<OAuthTokenResult, String> {
    let _guard = refresh_lock().lock().await;
    let creds =
        load_oauth_credentials().ok_or_else(|| "Not signed in to Google Drive".to_string())?;
    let saved = load_stored_tokens().ok_or_else(|| "Not signed in to Google Drive".to_string())?;

    let res = http_client()
        .post(&creds.token_uri)
        .form(&[
            ("client_id", creds.client_id.as_str()),
            ("client_secret", creds.client_secret.as_str()),
            ("refresh_token", saved.refresh_token.as_str()),
            ("grant_type", "refresh_token"),
        ])
        .send()
        .await
        .map_err(|e| format!("Refresh failed: {e}"))?;

    let status_code = res.status();
    let body = res
        .text()
        .await
        .map_err(|e| format!("Failed to read token refresh response: {e}"))?;
    let data: GoogleTokenResponse = serde_json::from_str(&body).map_err(|_| {
        format!(
            "Invalid token refresh response (HTTP {})",
            status_code.as_u16()
        )
    })?;

    if !status_code.is_success() || data.access_token.is_none() {
        if data.error.as_deref() == Some("invalid_grant") {
            clear_stored_tokens();
        }
        return Err(data
            .error
            .unwrap_or_else(|| "Token refresh failed".to_string()));
    }

    Ok(OAuthTokenResult {
        access_token: data.access_token.unwrap_or_default(),
        expires_at: unix_now_ms() + data.expires_in.unwrap_or(3600) * 1000,
        email: saved.email,
    })
}
