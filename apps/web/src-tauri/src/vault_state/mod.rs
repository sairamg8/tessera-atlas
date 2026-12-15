use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{OnceLock, RwLock};

use loreweft_core::attachments::AttachmentMeta;
use loreweft_core::vault::Vault;
use serde::{Deserialize, Serialize};

mod dto;
mod opener;
mod paths;
mod registry;
mod roots;

#[allow(unused_imports)]
pub(crate) use dto::*;
#[allow(unused_imports)]
pub(crate) use opener::*;
#[allow(unused_imports)]
pub(crate) use paths::*;
#[allow(unused_imports)]
pub(crate) use registry::*;
#[allow(unused_imports)]
pub(crate) use roots::*;
