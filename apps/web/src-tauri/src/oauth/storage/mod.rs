use super::types::{OAuthClientConfig, RawOAuthFile, StoredTokens};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

mod config;
mod files;
mod paths;
mod keyring_store;
mod tokens;

#[allow(unused_imports)]
pub use config::*;
#[allow(unused_imports)]
pub use files::*;
#[allow(unused_imports)]
pub use paths::*;
#[allow(unused_imports)]
pub use tokens::*;
#[allow(unused_imports)]
pub(crate) use paths::GOOGLE_TOKEN_URI;

#[cfg(test)]
mod tests;
