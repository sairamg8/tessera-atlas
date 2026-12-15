use super::*;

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

pub(super) fn device_poll_pending() -> DevicePollResult {
    DevicePollResult {
        status: "pending".to_string(),
        access_token: None,
        expires_at: None,
        email: None,
        error: None,
    }
}

pub(super) fn device_poll_error(message: impl Into<String>) -> DevicePollResult {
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

    // B-29: serialise load->save with refreshes so a stale snapshot never overwrites newer tokens.
    let _token_guard = refresh_lock().lock().await;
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
