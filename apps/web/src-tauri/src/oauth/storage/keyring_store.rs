//! B-08: Google OAuth tokens in the OS keyring (Secret Service on Linux, Credential Manager on
//! Windows, Keychain on macOS). Every call runs on its own thread with a timeout, so a missing
//! or locked keyring can neither block the async runtime nor hang the app; callers then fall
//! back to the 0600 JSON file.

const SERVICE: &str = "tessera-atlas";
const ACCOUNT: &str = "google-oauth-tokens";
/// Long enough for the user to answer a "unlock keyring" prompt.
const TIMEOUT_SECS: u64 = 20;

/// Off in unit tests (never touch the developer's real keyring) and when
/// `TESSERA_DISABLE_KEYRING=1` (headless boxes, debugging).
pub(super) fn keyring_enabled() -> bool {
    if cfg!(test) {
        return false;
    }
    !matches!(
        std::env::var("TESSERA_DISABLE_KEYRING").ok().as_deref().map(str::trim),
        Some("1" | "true" | "yes")
    )
}

#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
fn run<T: Send + 'static>(
    f: impl FnOnce(keyring::Entry) -> Result<T, keyring::Error> + Send + 'static,
) -> Result<T, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let res = keyring::Entry::new(SERVICE, ACCOUNT)
            .and_then(f)
            .map_err(|e| e.to_string());
        let _ = tx.send(res);
    });
    rx.recv_timeout(std::time::Duration::from_secs(TIMEOUT_SECS))
        .map_err(|_| "OS keyring did not answer in time".to_string())?
}

/// `Ok(None)` = keyring works but holds no tokens; `Err` = keyring unavailable.
#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
pub(super) fn keyring_get() -> Result<Option<String>, String> {
    run(|entry| match entry.get_password() {
        Ok(s) => Ok(Some(s)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e),
    })
}

#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
pub(super) fn keyring_set(secret: &str) -> Result<(), String> {
    let secret = secret.to_string();
    run(move |entry| entry.set_password(&secret))
}

#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
pub(super) fn keyring_delete() -> Result<(), String> {
    run(|entry| match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e),
    })
}

#[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
pub(super) fn keyring_get() -> Result<Option<String>, String> {
    Err("no OS keyring on this platform".to_string())
}

#[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
pub(super) fn keyring_set(_secret: &str) -> Result<(), String> {
    Err("no OS keyring on this platform".to_string())
}

#[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
pub(super) fn keyring_delete() -> Result<(), String> {
    Ok(())
}

/// Real-keyring round trip on a throwaway entry (never the token entry). Opt-in:
/// `cargo test -p tessera-atlas-desktop keyring_round_trip -- --ignored`.
#[cfg(all(test, any(target_os = "linux", target_os = "windows", target_os = "macos")))]
#[test]
#[ignore]
fn keyring_round_trip_on_throwaway_entry() {
    let handle = std::thread::spawn(|| {
        let entry = keyring::Entry::new(SERVICE, "selftest-throwaway").expect("entry");
        entry.set_password("v1").expect("set");
        assert_eq!(entry.get_password().expect("get"), "v1");
        entry.delete_credential().expect("delete");
        assert!(matches!(entry.get_password(), Err(keyring::Error::NoEntry)));
    });
    handle.join().expect("keyring thread");
}
