use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
pub(crate) struct OAuthClientEntry {
    pub(crate) client_id: String,
    pub(crate) client_secret: String,
    pub(crate) token_uri: Option<String>,
}

#[derive(Deserialize)]
pub(crate) struct OAuthJsonFile {
    pub(crate) installed: Option<OAuthClientEntry>,
    pub(crate) web: Option<OAuthClientEntry>,
    pub(crate) client_id: Option<String>,
    pub(crate) client_secret: Option<String>,
    pub(crate) token_uri: Option<String>,
}

pub(crate) struct OAuthCreds {
    pub(crate) client_id: String,
    pub(crate) client_secret: String,
    pub(crate) token_uri: String,
}

#[derive(Serialize, Deserialize, Clone)]
pub(crate) struct StoredTokens {
    pub(crate) refresh_token: String,
    pub(crate) email: Option<String>,
    #[serde(rename = "updatedAt")]
    pub(crate) updated_at: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalOAuthStatus {
    pub(crate) configured: bool,
    pub(crate) client_id: Option<String>,
    pub(crate) has_refresh_token: bool,
    pub(crate) email: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCodePrompt {
    pub(crate) device_code: String,
    pub(crate) user_code: String,
    pub(crate) verification_url: String,
    pub(crate) expires_in: u64,
    pub(crate) interval: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevicePollResult {
    pub(crate) status: String,
    pub(crate) access_token: Option<String>,
    pub(crate) expires_at: Option<u64>,
    pub(crate) email: Option<String>,
    pub(crate) error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthTokenResult {
    pub(crate) access_token: String,
    pub(crate) expires_at: u64,
    pub(crate) email: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveBackupResult {
    pub(crate) ok: bool,
    pub(crate) location: String,
}

#[derive(Deserialize)]
pub(crate) struct GoogleDeviceCodeResponse {
    pub(crate) device_code: Option<String>,
    pub(crate) user_code: Option<String>,
    pub(crate) verification_url: Option<String>,
    pub(crate) expires_in: Option<u64>,
    pub(crate) interval: Option<u64>,
    pub(crate) error: Option<String>,
    pub(crate) error_description: Option<String>,
}

#[derive(Deserialize)]
pub(crate) struct GoogleTokenResponse {
    pub(crate) access_token: Option<String>,
    pub(crate) refresh_token: Option<String>,
    pub(crate) expires_in: Option<u64>,
    pub(crate) error: Option<String>,
    pub(crate) error_description: Option<String>,
}

#[derive(Deserialize)]
pub(crate) struct GoogleUserInfo {
    pub(crate) email: Option<String>,
}
