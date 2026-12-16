use std::collections::BTreeMap;

use crate::yaml::{is_known_key, parse_inline_yaml_list, quote_yaml_if_needed, sanitize_yaml_key, unquote_yaml};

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

    if lines.next().map(str::trim_end) == Some("---") {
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
            // B-19: indented lines are YAML continuations (block scalars, wrapped flow lists).
            t.is_empty()
                || t.starts_with('#')
                || t.starts_with("- ")
                || t.contains(':')
                || raw_line.starts_with([' ', '\t'])
        });

        if closed && looks_like_yaml {
            let mut active_list_key: Option<String> = None;
            // Unknown key whose indented / `- item` continuation lines are preserved verbatim.
            let mut block: Option<(String, String)> = None;

            for raw_line in fm_lines {
                let trimmed = raw_line.trim();
                if trimmed.is_empty() || trimmed.starts_with('#') {
                    continue;
                }
                if let Some((key, raw_val)) = &block {
                    let indented = raw_line.starts_with([' ', '\t']);
                    if indented || trimmed.starts_with("- ") {
                        let slot = fm.extra.entry(key.clone()).or_default();
                        if !slot.contains('\n') {
                            *slot = raw_val.clone();
                        }
                        slot.push('\n');
                        slot.push_str(raw_line.trim_end());
                        continue;
                    }
                    block = None;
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

                // B-20: an indented line that belongs to no list/block is a continuation of a known key
                // (e.g. `icon:\n  foo: bar`); it must not be promoted to a bogus top-level key.
                if raw_line.starts_with([' ', '\t']) {
                    continue;
                }

                if let Some((k, v)) = trimmed.split_once(':') {
                    let key = k.trim();
                    let val = v.trim();
                    // B-20: a known key with an empty value may open a nested block
                    // (`icon:\n  foo: bar`); keep its indented lines verbatim in `extra`.
                    if val.is_empty() && key != "tags" && is_known_key(key) {
                        block = Some((key.to_string(), String::new()));
                        continue;
                    }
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
                            let unq = unquote_yaml(val);
                            // B-20: keep quotes on quoted numeric/bool-looking strings ("01234", "true").
                            let quoted = val.len() >= 2
                                && (val.starts_with('"') || val.starts_with('\''))
                                && val.ends_with(val.chars().next().unwrap_or('"'));
                            if quoted && crate::yaml::is_ambiguous_scalar(&unq) {
                                fm.extra.insert(key.to_string(), val.to_string());
                            } else {
                                fm.extra.insert(key.to_string(), unq);
                            }
                            block = Some((key.to_string(), val.to_string()));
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
        if clean_k.is_empty() || clean_k == "tags" {
            continue;
        }
        // B-20: a known key survives in `extra` only as a nested block the typed field could not
        // hold, and only when the typed field did not already write that key.
        if is_known_key(&clean_k) && (!v.contains('\n') || out.contains(&format!("\n{}:", clean_k))) {
            continue;
        }
        if let Some((first, rest)) = v.split_once('\n') {
            let is_block = rest
                .split('\n')
                .all(|l| l.starts_with([' ', '\t']) || l.starts_with("- "));
            if is_block {
                let sep = if first.is_empty() { "" } else { " " };
                out.push_str(&format!("{}:{}{}\n{}\n", clean_k, sep, first, rest));
                continue;
            }
        }
        if crate::yaml::is_preserved_quoted(v) {
            out.push_str(&format!("{}: {}\n", clean_k, v));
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
#[path = "frontmatter_tests.rs"]
mod tests;
