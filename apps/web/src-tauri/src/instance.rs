//! Single-instance guard (unix socket + advisory lock, B-28).

use std::fs;
#[cfg(all(unix, desktop))]
use std::io::{Read, Write};
#[cfg(all(unix, desktop))]
use std::path::{Path, PathBuf};

use crate::vault_state;

#[cfg(all(unix, desktop))]
pub(crate) fn instance_socket_path() -> Option<PathBuf> {
    // B-28: same config dir as everything else (honours XDG_CONFIG_HOME).
    let dir = vault_state::config_dir().ok()?;
    Some(dir.join("instance.sock"))
}

#[cfg(all(unix, desktop))]
pub(crate) enum InstanceRole {
    Primary(Option<std::os::unix::net::UnixListener>),
    SecondaryWoken,
}

/// Attempts to wake an already-running background Loreweft instance.
/// Only exits early when an existing instance explicitly replies `LOREWEFT_ACK`.
#[cfg(all(unix, desktop))]
pub(crate) fn try_wake_existing(sock_path: &Path) -> bool {
    use std::os::unix::net::UnixStream;
    use std::time::Duration;
    let Ok(mut stream) = UnixStream::connect(sock_path) else { return false };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(600)));
    if stream.write_all(b"LOREWEFT_SHOW\n").is_err() {
        return false;
    }
    let mut ack = [0u8; 32];
    match stream.read(&mut ack) {
        Ok(n) => std::str::from_utf8(&ack[..n]).unwrap_or("").starts_with("LOREWEFT_ACK"),
        Err(_) => false,
    }
}

#[cfg(all(unix, desktop))]
pub(crate) fn acquire_single_instance() -> InstanceRole {
    use std::os::unix::net::UnixListener;
    use std::time::Duration;

    let sock_path = match instance_socket_path() {
        Some(p) => p,
        None => return InstanceRole::Primary(None),
    };

    if try_wake_existing(&sock_path) {
        return InstanceRole::SecondaryWoken;
    }

    // B-28: serialise "remove stale socket + bind" with an advisory lock, so two launches within a few
    // ms cannot both become primary. The lock is held for the life of the primary process.
    static INSTANCE_LOCK: std::sync::OnceLock<fs::File> = std::sync::OnceLock::new();
    let lock_path = sock_path.with_file_name("instance.lock");
    if let Ok(file) = fs::OpenOptions::new().create(true).truncate(false).write(true).open(&lock_path) {
        if file.try_lock().is_err() {
            // Another launch is becoming (or is) primary: give it a moment, then wake it.
            for _ in 0..10 {
                std::thread::sleep(Duration::from_millis(150));
                if try_wake_existing(&sock_path) {
                    return InstanceRole::SecondaryWoken;
                }
            }
            return InstanceRole::Primary(None);
        }
        let _ = INSTANCE_LOCK.set(file);
    }

    if sock_path.exists() {
        let _ = fs::remove_file(&sock_path);
    }

    InstanceRole::Primary(UnixListener::bind(&sock_path).ok())
}
