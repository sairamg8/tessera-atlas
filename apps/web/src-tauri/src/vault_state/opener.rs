use super::*;

/// File types that would execute code if handed to the OS opener (`start`, `xdg-open`, `open`).
const BLOCKED_OPEN_EXTENSIONS: &[&str] = &[
    "exe", "bat", "cmd", "com", "scr", "msi", "msp", "ps1", "psm1", "vbs", "vbe", "js", "jse",
    "wsf", "wsh", "hta", "cpl", "dll", "inf", "reg", "lnk", "pif", "jar", "sh", "bash", "command",
    "desktop", "appimage", "run", "app", "py", "pyw", "rb", "pl", "php", "html", "htm", "xhtml", "svg",
    "deb", "rpm", "pkg", "dmg", "apk", "url", "webloc", "scpt", "workflow", "action", "bin",
];

pub(crate) fn is_blocked_for_open(path: &Path) -> bool {
    // B-15: anything with an executable bit set (extension-less binaries/scripts) is refused too.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if fs::metadata(path).is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0) {
            return true;
        }
    }
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| BLOCKED_OPEN_EXTENSIONS.iter().any(|b| e.eq_ignore_ascii_case(b)))
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub(crate) fn reap_child(mut child: std::process::Child) {
    // Wait on the opener helper so repeated opens do not leave zombie processes behind.
    std::thread::spawn(move || {
        let _ = child.wait();
    });
}

pub(crate) fn open_path_in_os(path: &Path) -> Result<(), String> {
    if is_blocked_for_open(path) {
        return Err(
            "Refusing to open an executable or script file; reveal its folder instead.".to_string(),
        );
    }
    #[cfg(target_os = "linux")]
    let status = std::process::Command::new("xdg-open").arg(path).spawn();
    #[cfg(target_os = "macos")]
    let status = std::process::Command::new("open").arg(path).spawn();
    // `explorer` takes the path as a plain argument; `cmd /C start` would let `&` in a file name run commands.
    #[cfg(target_os = "windows")]
    let status = std::process::Command::new("explorer").arg(path).spawn();

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = path;
        return Err("External OS file opener is desktop-only.".to_string());
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    status
        .map(reap_child)
        .map_err(|e| format!("Failed to open path in OS: {}", e))
}
