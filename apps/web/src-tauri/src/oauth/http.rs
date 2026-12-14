use super::storage::{clear_tokens, load_tokens, save_tokens, unix_now_ms};
use super::types::{
    DeviceFlowStartDto, DevicePollResult, GoogleDeviceCodeResponse, GoogleTokenResponse,
    GoogleUserInfo, OAuthClientConfig, StoredTokens,
};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

pub(crate) const GOOGLE_AUTH_URI: &str = "https://accounts.google.com/o/oauth2/v2/auth";
pub(crate) const GOOGLE_DEVICE_URI: &str = "https://oauth2.googleapis.com/device/code";
pub(crate) const DRIVE_DESKTOP_SCOPES: &str =
    "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.appdata email profile";
pub(crate) const DRIVE_DEVICE_SCOPE: &str = "https://www.googleapis.com/auth/drive.file email profile";

static HTTP_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
static REFRESH_LOCK: OnceLock<tauri::async_runtime::Mutex<()>> = OnceLock::new();

fn refresh_lock() -> &'static tauri::async_runtime::Mutex<()> {
    REFRESH_LOCK.get_or_init(|| tauri::async_runtime::Mutex::new(()))
}

/// Builds a preconfigured rustls HTTP client backed by Mozilla `webpki-roots`.
/// Using explicit roots avoids `rustls-platform-verifier`'s Android JNI requirement,
/// which would otherwise panic on Tokio worker threads inside async Tauri commands.
pub(crate) fn build_oauth_http_client() -> Result<reqwest::Client, String> {
    let mut root_store = rustls::RootCertStore::empty();
    root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());

    let tls_config = rustls::ClientConfig::builder_with_provider(Arc::new(
        rustls::crypto::aws_lc_rs::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .map_err(|e| format!("Failed to configure TLS protocol versions: {}", e))?
    .with_root_certificates(root_store)
    .with_no_client_auth();

    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .tls_backend_preconfigured(tls_config)
        .build()
        .map_err(|e| format!("Failed to build OAuth HTTP client: {}", e))
}

pub(crate) fn http_client() -> Result<&'static reqwest::Client, String> {
    if let Some(client) = HTTP_CLIENT.get() {
        return Ok(client);
    }
    let client = build_oauth_http_client()?;
    let _ = HTTP_CLIENT.set(client);
    Ok(HTTP_CLIENT.get().expect("HTTP_CLIENT initialized"))
}

pub(crate) async fn start_device_flow(cfg: &OAuthClientConfig) -> Result<DeviceFlowStartDto, String> {
    let client = http_client()?;
    let res = client
        .post(GOOGLE_DEVICE_URI)
        .form(&[
            ("client_id", cfg.client_id.as_str()),
            ("scope", DRIVE_DEVICE_SCOPE),
        ])
        .send()
        .await
        .map_err(|e| format!("Failed to reach Google OAuth: {}", e))?;

    let status = res.status();
    let body = res
        .text()
        .await
        .map_err(|e| format!("Failed to read Google OAuth response: {}", e))?;
    let parsed: GoogleDeviceCodeResponse = serde_json::from_str(&body)
        .map_err(|_| format!("Unexpected Google OAuth response (HTTP {})", status.as_u16()))?;

    if !status.is_success() || parsed.device_code.is_empty() || parsed.user_code.is_empty() {
        let msg = parsed
            .error_description
            .or(parsed.error)
            .unwrap_or_else(|| format!("Google OAuth error (HTTP {})", status));
        return Err(msg);
    }

    Ok(DeviceFlowStartDto {
        device_code: parsed.device_code,
        user_code: parsed.user_code,
        verification_url: if parsed.verification_url.is_empty() {
            "https://www.google.com/device".to_string()
        } else {
            parsed.verification_url
        },
        expires_in: parsed.expires_in,
        interval: parsed.interval.max(3),
    })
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

pub(crate) async fn poll_device_flow(
    cfg: &OAuthClientConfig,
    device_code: &str,
    fetch_email: bool,
) -> Result<DevicePollResult, String> {
    if device_code.is_empty() {
        return Ok(device_poll_error("Missing deviceCode"));
    }

    let mut form: Vec<(&str, String)> = vec![
        ("client_id", cfg.client_id.clone()),
        ("device_code", device_code.to_string()),
        (
            "grant_type",
            "urn:ietf:params:oauth:grant-type:device_code".to_string(),
        ),
    ];
    if !cfg.client_secret.is_empty() {
        form.push(("client_secret", cfg.client_secret.clone()));
    }

    let client = http_client()?;
    let res = match client.post(&cfg.token_uri).form(&form).send().await {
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

    let access_token = data.access_token.unwrap_or_default();
    if !status_code.is_success() || access_token.is_empty() {
        let code = data.error.as_deref().unwrap_or("");
        if code == "authorization_pending" || (code.is_empty() && status_code.is_server_error()) {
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
        return Ok(device_poll_error(
            data.error_description
                .or(data.error)
                .unwrap_or_else(|| format!("Sign-in failed (HTTP {})", status_code.as_u16())),
        ));
    }

    let mut email: Option<String> = None;
    if fetch_email {
        email = fetch_user_email(client, &access_token).await;
    }

    let existing = load_tokens();
    let resolved_email = email.or_else(|| existing.as_ref().and_then(|e| e.email.clone()));
    let refresh_token = data
        .refresh_token
        .or_else(|| existing.and_then(|e| e.refresh_token));
    let expires_in = data.expires_in.unwrap_or(3600);
    let expires_at = unix_now_ms() + expires_in.saturating_mul(1000);

    if let Err(err) = save_tokens(&StoredTokens {
        access_token: access_token.clone(),
        refresh_token,
        expires_at_ms: expires_at,
        email: resolved_email.clone(),
        updated_at: unix_now_ms(),
    }) {
        return Ok(device_poll_error(format!(
            "Google sign-in approved, but failed to persist OAuth tokens: {err}"
        )));
    }

    Ok(DevicePollResult {
        status: "authorized".to_string(),
        access_token: Some(access_token),
        expires_at: Some(expires_at),
        email: resolved_email,
        error: None,
    })
}

async fn fetch_user_email(client: &reqwest::Client, access_token: &str) -> Option<String> {
    let ui_res = client
        .get("https://www.googleapis.com/oauth2/v2/userinfo")
        .bearer_auth(access_token)
        .send()
        .await
        .ok()?;
    if !ui_res.status().is_success() {
        return None;
    }
    ui_res.json::<GoogleUserInfo>().await.ok().and_then(|u| u.email)
}

pub(crate) async fn exchange_auth_code(
    cfg: &OAuthClientConfig,
    auth_code: String,
    redirect_uri: String,
    code_verifier: String,
) -> Result<String, String> {
    let mut form: Vec<(&str, String)> = vec![
        ("code", auth_code),
        ("client_id", cfg.client_id.clone()),
        ("redirect_uri", redirect_uri),
        ("grant_type", "authorization_code".to_string()),
        ("code_verifier", code_verifier),
    ];
    if !cfg.client_secret.is_empty() {
        form.push(("client_secret", cfg.client_secret.clone()));
    }

    let client = http_client()?;
    let res = client
        .post(&cfg.token_uri)
        .form(&form)
        .send()
        .await
        .map_err(|e| format!("Token exchange network error: {}", e))?;

    if !res.status().is_success() {
        let status = res.status();
        let body = res.text().await.unwrap_or_default();
        return Err(format!("Google token exchange failed ({}): {}", status, body));
    }

    let tok: GoogleTokenResponse = res
        .json()
        .await
        .map_err(|e| format!("Failed to parse token response: {}", e))?;
    let access_token = tok.access_token.unwrap_or_default();
    if access_token.is_empty() {
        return Err("Google token exchange returned an empty access token.".to_string());
    }

    let fetched_email = fetch_user_email(client, &access_token).await;
    let existing = load_tokens();
    let existing_refresh = existing.as_ref().and_then(|t| t.refresh_token.clone());
    let existing_email = fetched_email.or_else(|| existing.and_then(|t| t.email));
    let expires_at_ms = unix_now_ms() + tok.expires_in.unwrap_or(3600).saturating_mul(1000);
    let stored = StoredTokens {
        access_token: access_token.clone(),
        refresh_token: tok.refresh_token.or(existing_refresh),
        expires_at_ms,
        email: existing_email,
        updated_at: unix_now_ms(),
    };
    save_tokens(&stored)?;
    Ok(access_token)
}

pub(crate) async fn refresh_access_token(
    cfg: &OAuthClientConfig,
    refresh_token: &str,
    existing_email: Option<String>,
) -> Result<(String, u64, Option<String>), String> {
    let _guard = refresh_lock().lock().await;
    // Re-check persisted tokens inside the lock so concurrent callers (Action + Knowledge)
    // share a just-completed refresh instead of sending a duplicate/stale refresh_token.
    if let Some(latest) = load_tokens() {
        let now = unix_now_ms();
        if !latest.access_token.is_empty()
            && latest.expires_at_ms > now + 60_000
            && now.saturating_sub(latest.updated_at) < 10_000
        {
            return Ok((
                latest.access_token,
                latest.expires_at_ms,
                latest.email.or(existing_email),
            ));
        }
    }
    let effective_refresh_token = load_tokens()
        .and_then(|t| t.refresh_token.filter(|s| !s.is_empty()))
        .unwrap_or_else(|| refresh_token.to_string());
    let mut form: Vec<(&str, String)> = vec![
        ("client_id", cfg.client_id.clone()),
        ("refresh_token", effective_refresh_token.clone()),
        ("grant_type", "refresh_token".to_string()),
    ];
    if !cfg.client_secret.is_empty() {
        form.push(("client_secret", cfg.client_secret.clone()));
    }

    let client = http_client()?;
    let res = client
        .post(&cfg.token_uri)
        .form(&form)
        .send()
        .await
        .map_err(|e| format!("Token refresh network error: {}", e))?;

    let status_code = res.status();
    let body = res
        .text()
        .await
        .map_err(|e| format!("Failed to read token refresh response: {}", e))?;

    if !status_code.is_success() {
        let is_invalid_grant = serde_json::from_str::<GoogleTokenResponse>(&body)
            .ok()
            .and_then(|err_data| err_data.error)
            .as_deref()
            == Some("invalid_grant")
            || body.contains("\"invalid_grant\"");
        if is_invalid_grant {
            let _ = clear_tokens();
        }
        return Err(format!("Google token refresh failed ({}): {}", status_code, body));
    }

    let tok: GoogleTokenResponse = serde_json::from_str(&body)
        .map_err(|_| format!("Invalid token refresh response (HTTP {})", status_code.as_u16()))?;
    let access_token = tok
        .access_token
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Token refresh returned no access token".to_string())?;
    let expires_at = unix_now_ms() + tok.expires_in.unwrap_or(3600).saturating_mul(1000);
    let updated = StoredTokens {
        access_token: access_token.clone(),
        refresh_token: tok.refresh_token.or(Some(effective_refresh_token)),
        expires_at_ms: expires_at,
        email: existing_email.clone(),
        updated_at: unix_now_ms(),
    };
    save_tokens(&updated)?;
    Ok((access_token, expires_at, existing_email))
}

#[cfg(test)]
mod tests {
    use super::build_oauth_http_client;

    #[test]
    fn builds_preconfigured_webpki_http_client() {
        let client = build_oauth_http_client();
        assert!(
            client.is_ok(),
            "expected TLS client to build cleanly: {:?}",
            client.err()
        );
    }
}
