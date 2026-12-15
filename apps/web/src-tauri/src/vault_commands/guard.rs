use super::*;

/// B-06: IPC commands may only touch the active vault or a registered workspace, never an
/// arbitrary caller-supplied directory.
pub(super) fn open_allowed(vault_path: &str) -> Result<Vault, String> {
    let want = Path::new(vault_path);
    let same = |a: &Path| a == want || (fs::canonicalize(a).ok().is_some() && fs::canonicalize(a).ok() == fs::canonicalize(want).ok());
    let allowed = crate::vault_state::is_allowed_vault_root(want)
        || crate::vault_state::get_active_vault_root().is_some_and(|r| same(&r))
        || crate::vault_state::read_registry_list()
            .iter()
            .any(|w| w.path.as_deref().is_some_and(|p| same(Path::new(p))));
    if !allowed {
        return Err("Vault path is not the active or a registered workspace".to_string());
    }
    Vault::open(vault_path).map_err(|e| format!("Failed to open vault: {:?}", e))
}

/// B-06: attachment read/delete must not reach hidden paths such as `.loreweft/*`.
pub(super) fn reject_hidden_rel(rel: &str) -> Result<(), String> {
    if rel.split(['/', '\\']).any(|seg| seg.starts_with('.')) {
        return Err("Hidden vault paths are not accessible".to_string());
    }
    Ok(())
}
