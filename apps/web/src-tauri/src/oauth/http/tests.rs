use super::build_oauth_http_client;
use super::client::{DRIVE_DESKTOP_SCOPES, DRIVE_DEVICE_SCOPE};

#[test]
fn builds_preconfigured_webpki_http_client() {
    let client = build_oauth_http_client();
    assert!(
        client.is_ok(),
        "expected TLS client to build cleanly: {:?}",
        client.err()
    );
}

#[test]
fn device_flow_requests_the_same_drive_scopes_as_pkce() {
    // B-23: device-flow tokens must be able to reach the appDataFolder fallback.
    assert!(DRIVE_DEVICE_SCOPE.contains("auth/drive.appdata"));
    assert!(DRIVE_DEVICE_SCOPE.contains("auth/drive.file"));
    assert_eq!(DRIVE_DEVICE_SCOPE, DRIVE_DESKTOP_SCOPES);
}
