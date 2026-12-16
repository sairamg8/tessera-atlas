use super::*;

pub(crate) const GOOGLE_AUTH_URI: &str = "https://accounts.google.com/o/oauth2/v2/auth";
pub(crate) const GOOGLE_DEVICE_URI: &str = "https://oauth2.googleapis.com/device/code";
pub(crate) const DRIVE_DESKTOP_SCOPES: &str =
    "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.appdata email profile";
// B-23: same Drive scopes as the PKCE flow. Without `drive.appdata` the `appDataFolder` fallback
// in gdriveDriveIo.ts failed with 403 for device-flow tokens. Both Drive scopes are on Google's
// allowed list for the device flow ("OAuth 2.0 for TV and Limited-Input Device Applications").
pub(crate) const DRIVE_DEVICE_SCOPE: &str = DRIVE_DESKTOP_SCOPES;

pub(super) static HTTP_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
pub(super) static REFRESH_LOCK: OnceLock<tauri::async_runtime::Mutex<()>> = OnceLock::new();

pub(super) fn refresh_lock() -> &'static tauri::async_runtime::Mutex<()> {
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
