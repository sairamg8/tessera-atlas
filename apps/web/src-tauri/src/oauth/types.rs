use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct InstalledCreds {
    pub(crate) client_id: String,
    #[serde(default)]
    pub(crate) client_secret: String,
    #[serde(default)]
    pub(crate) token_uri: Option<String>,
    #[serde(default)]
    pub(crate) redirect_uris: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub(crate) enum RawOAuthFile {
    GoogleInstalled { installed: InstalledCreds },
    GoogleWeb { web: InstalledCreds },
    Flat(InstalledCreds),
}

#[derive(Debug, Clone)]
pub struct OAuthClientConfig {
    pub client_id: String,
    pub client_secret: String,
    pub token_uri: String,
    pub source: String,
    pub supports_loopback_pkce: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct StoredTokens {
    #[serde(default)]
    pub access_token: String,
    #[serde(default)]
    pub refresh_token: Option<String>,
    #[serde(default)]
    pub expires_at_ms: u64,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default, rename = "updatedAt")]
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleOAuthStatusDto {
    pub configured: bool,
    pub connected: bool,
    pub supports_loopback_pkce: bool,
    pub config_source: Option<String>,
    pub client_id_hint: Option<String>,
    pub expires_at_ms: Option<u64>,
    pub email: Option<String>,
    /// B-08: `keyring`, `file` (0600 JSON fallback) or `none`.
    pub token_storage: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceFlowStartDto {
    pub device_code: String,
    pub user_code: String,
    pub verification_url: String,
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceFlowPollDto {
    pub status: String, // "pending" | "slow_down" | "authorized" | "error"
    pub access_token: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalOAuthStatus {
    pub configured: bool,
    pub client_id: Option<String>,
    pub has_refresh_token: bool,
    pub email: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCodePrompt {
    pub device_code: String,
    pub user_code: String,
    pub verification_url: String,
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevicePollResult {
    pub status: String,
    pub access_token: Option<String>,
    pub expires_at: Option<u64>,
    pub email: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthTokenResult {
    pub access_token: String,
    pub expires_at: u64,
    pub email: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct GoogleDeviceCodeResponse {
    #[serde(default)]
    pub(crate) device_code: String,
    #[serde(default)]
    pub(crate) user_code: String,
    #[serde(default)]
    pub(crate) verification_url: String,
    #[serde(default = "default_device_expires")]
    pub(crate) expires_in: u64,
    #[serde(default = "default_device_interval")]
    pub(crate) interval: u64,
    #[serde(default)]
    pub(crate) error: Option<String>,
    #[serde(default)]
    pub(crate) error_description: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct GoogleTokenResponse {
    #[serde(default)]
    pub(crate) access_token: Option<String>,
    #[serde(default)]
    pub(crate) refresh_token: Option<String>,
    #[serde(default)]
    pub(crate) expires_in: Option<u64>,
    #[serde(default)]
    pub(crate) error: Option<String>,
    #[serde(default)]
    pub(crate) error_description: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct GoogleUserInfo {
    #[serde(default)]
    pub(crate) email: Option<String>,
}

fn default_device_expires() -> u64 {
    1800
}

fn default_device_interval() -> u64 {
    5
}
