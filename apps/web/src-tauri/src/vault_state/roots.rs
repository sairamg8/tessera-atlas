use super::*;

static ACTIVE_VAULT_ROOT: OnceLock<RwLock<Option<PathBuf>>> = OnceLock::new();
pub(crate) static APP_DATA_DIR: OnceLock<PathBuf> = OnceLock::new();

pub(super) fn active_vault_lock() -> &'static RwLock<Option<PathBuf>> {
    ACTIVE_VAULT_ROOT.get_or_init(|| RwLock::new(None))
}

static ALLOWED_VAULT_ROOTS: OnceLock<RwLock<Vec<PathBuf>>> = OnceLock::new();

/// Roots the user has opened this session (via `vault_open`); other IPC commands may use only these
/// or a registered workspace (B-06).
pub(crate) fn allow_vault_root(path: &Path) {
    let lock = ALLOWED_VAULT_ROOTS.get_or_init(|| RwLock::new(Vec::new()));
    if let Ok(mut g) = lock.write() {
        if !g.iter().any(|p| p == path) {
            g.push(path.to_path_buf());
        }
    }
}

pub(crate) fn allowed_roots() -> Vec<PathBuf> {
    ALLOWED_VAULT_ROOTS.get().and_then(|l| l.read().ok()).map(|g| g.clone()).unwrap_or_default()
}

pub(crate) fn is_allowed_vault_root(path: &Path) -> bool {
    ALLOWED_VAULT_ROOTS
        .get()
        .and_then(|l| l.read().ok())
        .is_some_and(|g| g.iter().any(|p| p == path || fs::canonicalize(p).ok().is_some_and(|c| Some(c) == fs::canonicalize(path).ok())))
}

pub(crate) fn set_active_vault_root(path: &Path) {
    allow_vault_root(path);
    if let Ok(mut guard) = active_vault_lock().write() {
        *guard = Some(path.to_path_buf());
    }
}

pub(crate) fn get_active_vault_root() -> Option<PathBuf> {
    active_vault_lock().read().ok().and_then(|g| g.clone())
}
