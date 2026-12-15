use super::*;

pub(crate) fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

pub(crate) fn config_dir() -> Result<PathBuf, String> {
    #[cfg(mobile)]
    {
        let base = APP_DATA_DIR
            .get()
            .cloned()
            .ok_or_else(|| "App data directory not initialized yet".to_string())?;
        let dir = base.join("config");
        fs::create_dir_all(&dir).map_err(|e| format!("Failed to create config dir: {}", e))?;
        return Ok(dir);
    }

    #[cfg(desktop)]
    {
        let base = std::env::var("XDG_CONFIG_HOME")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var("HOME")
                    .or_else(|_| std::env::var("USERPROFILE"))
                    .ok()
                    .map(|h| PathBuf::from(h).join(".config"))
            })
            .ok_or_else(|| "Could not determine user config directory".to_string())?;
        let dir = base.join("tessera-atlas");
        fs::create_dir_all(&dir).map_err(|e| format!("Failed to create config dir: {}", e))?;
        Ok(dir)
    }
}

pub(super) fn workspaces_registry_path() -> Result<PathBuf, String> {
    Ok(config_dir()?.join("workspaces.json"))
}

pub(crate) fn sanitize_path_segment(seg: &str) -> String {
    let cleaned: String = seg
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '-',
            c if c.is_control() => '-', // B-30: NUL, newlines, etc.
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "Untitled".to_string()
    } else {
        // B-30: limit by bytes (ENAMETOOLONG is 255 bytes) as well as chars; leave room for " 2.md" suffixes.
        let mut out: String = trimmed.chars().take(80).collect();
        while out.len() > 200 {
            out.pop();
        }
        let out = out.trim_end().to_string();
        // B-30: Windows reserved device names.
        let stem = out.split('.').next().unwrap_or("").to_ascii_uppercase();
        let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
            || (stem.len() == 4
                && (stem.starts_with("COM") || stem.starts_with("LPT"))
                && stem.as_bytes()[3].is_ascii_digit());
        if reserved {
            format!("{}_", out)
        } else {
            out
        }
    }
}

pub(crate) fn sanitize_folder(folder: &str) -> String {
    folder
        .split(['/', '\\'])
        .map(|s| s.trim())
        .filter(|s| !s.is_empty() && *s != "." && *s != "..")
        .map(sanitize_path_segment)
        .collect::<Vec<_>>()
        .join("/")
}
