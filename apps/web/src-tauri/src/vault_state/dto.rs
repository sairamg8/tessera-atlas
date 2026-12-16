use super::*;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceRecordDto {
    pub id: String,
    pub name: String,
    pub icon: String,
    pub accent_color: String,
    pub storage_kind: String,
    pub path: Option<String>,
    pub attachments_dir: String,
    pub pinned: bool,
    pub created_at: u64,
    pub last_opened_at: u64,
    #[serde(default)]
    pub last_synced_at: Option<u64>,
    #[serde(default)]
    pub pending_deltas: Option<u32>,
    #[serde(default)]
    pub deleted_notes: Option<BTreeMap<String, u64>>,
    #[serde(default)]
    pub deleted_boards: Option<BTreeMap<String, u64>>,
    #[serde(default)]
    pub deleted_collections: Option<BTreeMap<String, u64>>,
    #[serde(default)]
    pub deleted_folders: Option<BTreeMap<String, u64>>,
    #[serde(default)]
    pub deleted_attachments: Option<BTreeMap<String, u64>>,
    #[serde(default)]
    pub base_note_hashes: Option<BTreeMap<String, String>>,
    #[serde(default)]
    pub reset_at: Option<u64>,
    /// Kept so a workspace restored from a factory-reset backup can beat its Drive tombstone.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentPinMeta {
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub pin_updated_at: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentDto {
    pub hash: String,
    pub rel_path: String,
    pub file_name: String,
    pub mime_type: String,
    pub size_bytes: u64,
    pub created_at: u64,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub pin_updated_at: Option<u64>,
}

impl From<AttachmentMeta> for AttachmentDto {
    fn from(m: AttachmentMeta) -> Self {
        Self {
            hash: m.hash,
            rel_path: m.rel_path,
            file_name: m.file_name,
            mime_type: m.mime_type,
            size_bytes: m.size_bytes,
            created_at: m.created_at,
            pinned: false,
            pin_updated_at: None,
        }
    }
}

pub(super) fn load_attachment_pins(vault: &Vault) -> BTreeMap<String, AttachmentPinMeta> {
    let Ok(raw) = fs::read_to_string(vault.root().join(".loreweft").join("attachments.json")) else {
        return BTreeMap::new();
    };
    serde_json::from_str::<BTreeMap<String, AttachmentPinMeta>>(&raw).unwrap_or_default()
}

pub(crate) fn apply_attachment_pins(vault: &Vault, list: Vec<AttachmentMeta>) -> Vec<AttachmentDto> {
    let pins = load_attachment_pins(vault);
    list.into_iter()
        .map(|m| {
            let mut dto = AttachmentDto::from(m);
            if let Some(pin_meta) = pins.get(&dto.rel_path) {
                dto.pinned = pin_meta.pinned;
                dto.pin_updated_at = pin_meta.pin_updated_at;
            }
            dto
        })
        .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskNoteDto {
    pub id: String,
    pub title: String,
    pub folder: String,
    pub rel_path: String,
    pub status: String,
    pub tags: Vec<String>,
    pub body: String,
    pub favorite: bool,
    #[serde(default)]
    pub pinned: bool,
    pub icon: Option<String>,
    pub created_at: u64,
    pub updated_at: u64,
    pub trashed_at: Option<u64>,
    pub properties: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultSnapshotDto {
    pub vault_path: String,
    pub manifest_json: Option<String>,
    pub notes: Vec<DiskNoteDto>,
    pub folders: Vec<String>,
    pub boards_json: Option<String>,
    pub canvas_json: Option<String>,
    pub collections_json: Option<String>,
    pub checkpoints_json: Option<String>,
    pub attachments: Vec<AttachmentDto>,
    /// B-14: markdown files that could not be read (e.g. not UTF-8), as `path: reason`.
    pub skipped_files: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveNotePayload {
    pub id: String,
    pub title: String,
    pub folder: String,
    pub status: String,
    pub tags: Vec<String>,
    pub body: String,
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub pinned: bool,
    pub icon: Option<String>,
    pub created_at: Option<u64>,
    #[serde(default)]
    pub updated_at: Option<u64>,
    pub trashed_at: Option<u64>,
    #[serde(default)]
    pub properties: BTreeMap<String, String>,
}
