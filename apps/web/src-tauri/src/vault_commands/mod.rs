use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use base64::Engine as _;
use loreweft_core::attachments::{list_attachments, save_attachment, save_attachment_at_rel_path};
use loreweft_core::frontmatter::{NoteFrontmatter, ParsedNote};
use loreweft_core::vault::Vault;

use crate::vault_state::{
    apply_attachment_pins, open_path_in_os, read_registry_list, sanitize_folder,
    sanitize_path_segment, set_active_vault_root, write_registry_list, AttachmentDto, DiskNoteDto,
    SaveNotePayload, VaultSnapshotDto, WorkspaceRecordDto, APP_DATA_DIR,
};

mod attachments;
mod external;
mod factory_backups;
mod factory_freshen;
mod guard;
mod meta;
mod notes;
mod open;
mod workspace;

pub(crate) use attachments::*;
pub(crate) use external::*;
pub(crate) use factory_backups::*;
pub(crate) use meta::*;
pub(crate) use notes::*;
pub(crate) use open::*;
pub(crate) use workspace::*;
#[allow(unused_imports)]
pub(self) use guard::*;
#[allow(unused_imports)]
pub(self) use notes::{
    file_mtime_ms, forget_known_mtime, known_mtimes_under, preserve_if_externally_modified,
    record_known_mtime, NOTE_SAVE_LOCK, PRESERVED_COPIES,
};
#[allow(unused_imports)]
pub(self) use workspace::read_meta_json_with_backup;
#[allow(unused_imports)]
pub(self) use notes::prev_file_belongs_to;

#[cfg(test)]
#[path = "tests_pins.rs"]
mod tests;

#[cfg(test)]
#[path = "tests_scale.rs"]
mod tests_scale;

#[cfg(test)]
#[path = "tests_commands.rs"]
mod vault_commands_tests;

#[cfg(test)]
#[path = "tests_external.rs"]
mod tests_external;

#[cfg(test)]
#[path = "tests_factory.rs"]
mod tests_factory;
