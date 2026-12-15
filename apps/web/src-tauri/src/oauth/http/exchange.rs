use super::*;

pub(super) async fn fetch_user_email(client: &reqwest::Client, access_token: &str) -> Option<String> {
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
    // B-29: serialise load->save with refreshes so a stale snapshot never overwrites newer tokens.
    let _token_guard = refresh_lock().lock().await;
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

/// B-29: best-effort revocation of the stored refresh/access token at Google (errors are ignored so a
/// disconnect always succeeds locally, even offline).
pub(crate) async fn revoke_stored_token() {
    let Some(tokens) = load_tokens() else { return };
    let token = tokens
        .refresh_token
        .filter(|t| !t.is_empty())
        .unwrap_or(tokens.access_token);
    if token.is_empty() {
        return;
    }
    if let Ok(client) = http_client() {
        let _ = client
            .post("https://oauth2.googleapis.com/revoke")
            .form(&[("token", token)])
            .timeout(std::time::Duration::from_secs(5))
            .send()
            .await;
    }
}
