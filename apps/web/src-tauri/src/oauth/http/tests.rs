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
