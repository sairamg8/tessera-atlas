//! `loreweft-core`: Local-first vault engine for Loreweft.
//!
//! Provides portable Markdown + YAML frontmatter parsing with stable note IDs,
//! Obsidian-style wikilink extraction, content-addressed binary attachments,
//! and crash-safe atomic vault file I/O.

pub mod attachments;
pub mod frontmatter;
pub mod links;
pub mod vault;

pub use attachments::{list_attachments, mime_from_path, save_attachment, sha256_hex, AttachmentMeta};
pub use frontmatter::{NoteFrontmatter, ParsedNote};
pub use links::{extract_wikilinks, WikiLink};
pub use vault::{Vault, VaultError};
