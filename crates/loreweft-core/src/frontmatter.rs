use std::collections::BTreeMap;

/// Structured YAML frontmatter metadata attached to every Loreweft Markdown note.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NoteFrontmatter {
    pub id: String,
    pub title: String,
    pub status: String,
    pub tags: Vec<String>,
    pub favorite: bool,
    pub pinned: bool,
    pub icon: Option<String>,
    pub created_at: Option<u64>,
    pub updated_at: Option<u64>,
    pub trashed_at: Option<u64>,
    pub extra: BTreeMap<String, String>,
}

/// A parsed Markdown note split into its frontmatter and body.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedNote {
    pub frontmatter: NoteFrontmatter,
    pub body: String,
}

fn unquote_yaml(val: &str) -> String {
    let trimmed = val.trim();
    if trimmed.len() >= 2 && trimmed.starts_with('"') && trimmed.ends_with('"') {
        let inner = &trimmed[1..trimmed.len() - 1];
        let mut out = String::with_capacity(inner.len());
        let mut chars = inner.chars();
        while let Some(ch) = chars.next() {
            if ch == '\\' {
                match chars.next() {
                    Some('n') => out.push('\n'),
                    Some('r') => out.push('\r'),
                    Some('t') => out.push('\t'),
                    Some('"') => out.push('"'),
                    Some('\\') => out.push('\\'),
                    Some(other) => {
                        out.push('\\');
                        out.push(other);
                    }
                    None => out.push('\\'),
                }
            } else {
                out.push(ch);
            }
        }
        out
    } else if trimmed.len() >= 2 && trimmed.starts_with('\'') && trimmed.ends_with('\'') {
        trimmed[1..trimmed.len() - 1].replace("''", "'")
    } else {
        trimmed.to_string()
    }
}

fn quote_yaml_if_needed(val: &str) -> String {
    let starts_special = val.starts_with([' ', '-', '@', '&', '*', '!', '|', '>', '%', '?']);
    let needs_quote = val.is_empty()
        || starts_special
        || val.contains(':')
        || val.contains('#')
        || val.contains('"')
        || val.contains('\'')
        || val.contains('\n')
        || val.contains('\r')
        || val.contains('\\')
        || val.contains(',')
        || val.contains('[')
        || val.contains(']')
        || val.contains('{')
        || val.contains('}')
        || val.ends_with(' ');
    if needs_quote {
        let escaped = val
            .replace('\\', "\\\\")
            .replace('"', "\\\"")
            .replace('\r', "\\r")
            .replace('\n', "\\n");
        format!("\"{}\"", escaped)
    } else {
        val.to_string()
    }
}

fn sanitize_yaml_key(raw: &str) -> String {
    raw.chars()
        .filter(|c| !matches!(c, ':' | '\n' | '\r'))
        .collect::<String>()
        .trim()
        .trim_start_matches(['-', '#'])
        .trim()
        .to_string()
}

fn parse_inline_yaml_list(val: &str) -> Vec<String> {
    let inner = val.trim().trim_start_matches('[').trim_end_matches(']').trim();
    if inner.is_empty() {
        return Vec::new();
    }
    let mut items = Vec::new();
    let mut current = String::new();
    let mut quote: Option<char> = None;
    let mut escaped = false;
    for ch in inner.chars() {
        if escaped {
            current.push(ch);
            escaped = false;
            continue;
        }
        if quote == Some('"') && ch == '\\' {
            current.push(ch);
            escaped = true;
            continue;
        }
        if let Some(q) = quote {
            current.push(ch);
            if ch == q {
                quote = None;
            }
        } else if ch == '"' || ch == '\'' {
            quote = Some(ch);
            current.push(ch);
        } else if ch == ',' {
            let item = unquote_yaml(&current).trim_start_matches('#').to_string();
            if !item.is_empty() {
                items.push(item);
            }
            current.clear();
        } else {
            current.push(ch);
        }
    }
    let last = unquote_yaml(&current).trim_start_matches('#').to_string();
    if !last.is_empty() {
        items.push(last);
    }
    items
}

/// Parses a Markdown document with optional `---` YAML frontmatter.
/// Supports CRLF, empty frontmatter, inline `[a, b]` and Obsidian multi-line `- item` tag lists,
/// Loreweft metadata (`favorite`, `icon`, `createdAt`, `trashedAt`), and preserves unknown user keys.
pub fn parse_note(raw: &str, fallback_id: &str, fallback_title: &str) -> ParsedNote {
    let mut fm = NoteFrontmatter {
        id: fallback_id.to_string(),
        title: fallback_title.to_string(),
        status: "backlog".to_string(),
        tags: Vec::new(),
        favorite: false,
        pinned: false,
        icon: None,
        created_at: None,
        updated_at: None,
        trashed_at: None,
        extra: BTreeMap::new(),
    };

    let normalized = raw.trim_start_matches('\u{feff}').replace("\r\n", "\n");
    let mut lines = normalized.split('\n');

    if lines.next() == Some("---") {
        let mut fm_lines = Vec::new();
        let mut closed = false;
        let mut body_lines = Vec::new();

        for line in lines {
            if !closed {
                if line.trim() == "---" {
                    closed = true;
                } else {
                    fm_lines.push(line);
                }
            } else {
                body_lines.push(line);
            }
        }

        let looks_like_yaml = fm_lines.iter().all(|raw_line| {
            let t = raw_line.trim();
            t.is_empty() || t.starts_with('#') || t.starts_with("- ") || t.contains(':')
        });

        if closed && looks_like_yaml {
            let mut active_list_key: Option<String> = None;

            for raw_line in fm_lines {
                let trimmed = raw_line.trim();
                if trimmed.is_empty() || trimmed.starts_with('#') {
                    continue;
                }

                // Multi-line YAML list item (e.g. "  - rust")
                if let Some(raw_item) = trimmed.strip_prefix("- ") {
                    if active_list_key.as_deref() == Some("tags") {
                        let item = unquote_yaml(raw_item)
                            .trim_start_matches('#')
                            .to_string();
                        if !item.is_empty() && !fm.tags.contains(&item) {
                            fm.tags.push(item);
                        }
                    }
                    continue;
                }

                active_list_key = None;

                if let Some((k, v)) = trimmed.split_once(':') {
                    let key = k.trim();
                    let val = v.trim();
                    match key {
                        "id" if !val.is_empty() => fm.id = unquote_yaml(val),
                        "title" if !val.is_empty() => fm.title = unquote_yaml(val),
                        "status" if !val.is_empty() => fm.status = unquote_yaml(val),
                        "favorite" => {
                            fm.favorite = matches!(
                                unquote_yaml(val).to_lowercase().as_str(),
                                "true" | "yes" | "1"
                            );
                        }
                        "pinned" => {
                            fm.pinned = matches!(
                                unquote_yaml(val).to_lowercase().as_str(),
                                "true" | "yes" | "1"
                            );
                        }
                        "icon" => {
                            let u = unquote_yaml(val);
                            if !u.is_empty() {
                                fm.icon = Some(u);
                            }
                        }
                        "createdAt" | "created_at" => {
                            if let Ok(ts) = unquote_yaml(val).parse::<u64>() {
                                fm.created_at = Some(ts);
                            }
                        }
                        "updatedAt" | "updated_at" => {
                            if let Ok(ts) = unquote_yaml(val).parse::<u64>() {
                                fm.updated_at = Some(ts);
                            }
                        }
                        "trashedAt" | "trashed_at" => {
                            let u = unquote_yaml(val);
                            if u != "null" && !u.is_empty() {
                                if let Ok(ts) = u.parse::<u64>() {
                                    fm.trashed_at = Some(ts);
                                }
                            }
                        }
                        "tags" => {
                            if val.is_empty() {
                                active_list_key = Some("tags".to_string());
                            } else {
                                fm.tags = parse_inline_yaml_list(val);
                            }
                        }
                        _ => {
                            fm.extra.insert(key.to_string(), unquote_yaml(val));
                        }
                    }
                }
            }

            let body = body_lines.join("\n").trim_start_matches('\n').to_string();
            return ParsedNote {
                frontmatter: fm,
                body,
            };
        }
    }

    ParsedNote {
        frontmatter: fm,
        body: normalized,
    }
}

/// Serializes a `ParsedNote` back into clean, human-readable Markdown with YAML frontmatter.
pub fn serialize_note(note: &ParsedNote) -> String {
    let mut out = String::new();
    out.push_str("---\n");
    out.push_str(&format!(
        "id: {}\n",
        quote_yaml_if_needed(&note.frontmatter.id)
    ));
    out.push_str(&format!(
        "title: {}\n",
        quote_yaml_if_needed(&note.frontmatter.title)
    ));
    out.push_str(&format!(
        "status: {}\n",
        quote_yaml_if_needed(&note.frontmatter.status)
    ));
    let formatted_tags: Vec<String> = note
        .frontmatter
        .tags
        .iter()
        .map(|t| quote_yaml_if_needed(t))
        .collect();
    out.push_str(&format!("tags: [{}]\n", formatted_tags.join(", ")));
    if note.frontmatter.favorite {
        out.push_str("favorite: true\n");
    }
    if note.frontmatter.pinned {
        out.push_str("pinned: true\n");
    }
    if let Some(icon) = &note.frontmatter.icon {
        if !icon.trim().is_empty() {
            out.push_str(&format!("icon: {}\n", quote_yaml_if_needed(icon)));
        }
    }
    if let Some(created_at) = note.frontmatter.created_at {
        out.push_str(&format!("createdAt: {}\n", created_at));
    }
    if let Some(updated_at) = note.frontmatter.updated_at {
        out.push_str(&format!("updatedAt: {}\n", updated_at));
    }
    if let Some(trashed_at) = note.frontmatter.trashed_at {
        out.push_str(&format!("trashedAt: {}\n", trashed_at));
    }
    for (k, v) in &note.frontmatter.extra {
        let clean_k = sanitize_yaml_key(k);
        if clean_k.is_empty()
            || matches!(
                clean_k.as_str(),
                "id" | "title"
                    | "status"
                    | "tags"
                    | "favorite"
                    | "pinned"
                    | "icon"
                    | "createdAt"
                    | "created_at"
                    | "updatedAt"
                    | "updated_at"
                    | "trashedAt"
                    | "trashed_at"
            )
        {
            continue;
        }
        out.push_str(&format!("{}: {}\n", clean_k, quote_yaml_if_needed(v)));
    }
    out.push_str("---\n\n");
    out.push_str(&note.body);
    if !out.ends_with('\n') {
        out.push('\n');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_frontmatter_with_colons_crlf_and_metadata() {
        let raw = "---\r\nid: 01JE5X9K2M\r\ntitle: \"Loreweft: Architecture #1\"\r\nstatus: in-progress\r\ntags:\r\n  - architecture\r\n  - \"#local-first\"\r\nfavorite: true\r\npinned: true\r\nicon: \"🧭\"\r\ncreatedAt: 1700000000000\r\nupdatedAt: 1700000005555\r\npriority: high\r\n---\r\n\r\n## Vision\r\nOffline first.\r\n";
        let parsed = parse_note(raw, "fallback", "Untitled");
        assert_eq!(parsed.frontmatter.id, "01JE5X9K2M");
        assert_eq!(parsed.frontmatter.title, "Loreweft: Architecture #1");
        assert_eq!(parsed.frontmatter.status, "in-progress");
        assert_eq!(
            parsed.frontmatter.tags,
            vec!["architecture", "local-first"]
        );
        assert!(parsed.frontmatter.favorite);
        assert!(parsed.frontmatter.pinned);
        assert_eq!(parsed.frontmatter.icon.as_deref(), Some("🧭"));
        assert_eq!(parsed.frontmatter.created_at, Some(1700000000000));
        assert_eq!(parsed.frontmatter.updated_at, Some(1700000005555));
        assert_eq!(
            parsed.frontmatter.extra.get("priority").map(String::as_str),
            Some("high")
        );
        assert!(parsed.body.starts_with("## Vision"));

        let serialized = serialize_note(&parsed);
        assert!(serialized.contains("title: \"Loreweft: Architecture #1\""));
        assert!(serialized.contains("favorite: true"));
        assert!(serialized.contains("pinned: true"));
        assert!(serialized.contains("priority: high"));
        let reparsed = parse_note(&serialized, "fallback", "Untitled");
        assert_eq!(parsed, reparsed);
    }

    #[test]
    fn handles_empty_frontmatter() {
        let raw = "---\n---\nBody only.";
        let parsed = parse_note(raw, "id1", "Fallback");
        assert_eq!(parsed.frontmatter.id, "id1");
        assert_eq!(parsed.body, "Body only.");
    }

    #[test]
    fn preserves_backslashes_commas_and_horizontal_rule_markdown() {
        let mut extra = BTreeMap::new();
        extra.insert("path".into(), r"C:\notes\new".into());
        let note = ParsedNote {
            frontmatter: NoteFrontmatter {
                id: "id_bs".into(),
                title: r"Regex: \n and \t".into(),
                status: "backlog".into(),
                tags: vec!["a, b".into(), "plain".into()],
                favorite: false,
                pinned: false,
                icon: None,
                created_at: None,
                updated_at: Some(1700000001234),
                trashed_at: None,
                extra,
            },
            body: "Body".into(),
        };
        let raw = serialize_note(&note);
        let reparsed = parse_note(&raw, "fallback", "Untitled");
        assert_eq!(reparsed.frontmatter.title, r"Regex: \n and \t");
        assert_eq!(reparsed.frontmatter.tags, vec!["a, b", "plain"]);
        assert_eq!(
            reparsed.frontmatter.extra.get("path").map(String::as_str),
            Some(r"C:\notes\new")
        );

        let hr_md = "---\nThis is a plain section under a horizontal rule\n---\nMore text.";
        let parsed_hr = parse_note(hr_md, "id_hr", "HR");
        assert_eq!(parsed_hr.body, hr_md);
    }
}
