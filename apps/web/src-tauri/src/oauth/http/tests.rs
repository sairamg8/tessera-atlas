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
fn device_flow_never_requests_drive_appdata() {
    // B-23: Google answers `invalid_scope` for drive.appdata in the device flow; asking for it
    // breaks every device-flow sign-in.
    assert!(!DRIVE_DEVICE_SCOPE.contains("drive.appdata"));
    assert!(DRIVE_DEVICE_SCOPE.contains("auth/drive.file"));
    assert!(DRIVE_DESKTOP_SCOPES.contains("auth/drive.appdata"));
}
