use crate::oauth::storage::{tessera_config_dir as config_dir, unix_now_ms};
use base64::Engine as _;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::process::Command;

mod external;
mod media;
mod snapshot;

#[allow(unused_imports)]
pub(crate) use external::*;
#[allow(unused_imports)]
pub(crate) use media::*;
#[allow(unused_imports)]
pub(crate) use snapshot::*;

#[cfg(test)]
#[path = "tests.rs"]
mod platform_commands_tests;
