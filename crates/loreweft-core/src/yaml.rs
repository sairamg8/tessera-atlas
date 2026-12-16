//! Minimal YAML scalar/list helpers used by the frontmatter parser and serializer.

pub(crate) fn unquote_yaml(val: &str) -> String {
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

pub(crate) fn quote_yaml_if_needed(val: &str) -> String {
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

pub(crate) fn sanitize_yaml_key(raw: &str) -> String {
    raw.chars()
        .filter(|c| !matches!(c, ':' | '\n' | '\r'))
        .collect::<String>()
        .trim()
        .trim_start_matches(['-', '#'])
        .trim()
        .to_string()
}

pub(crate) fn parse_inline_yaml_list(val: &str) -> Vec<String> {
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

/// B-20: a scalar that YAML would read as a number/bool/null when unquoted.
pub(crate) fn is_ambiguous_scalar(inner: &str) -> bool {
    let t = inner.trim();
    !t.is_empty()
        && (t.parse::<f64>().is_ok()
            || matches!(
                t.to_ascii_lowercase().as_str(),
                "true" | "false" | "yes" | "no" | "on" | "off" | "null" | "~"
            ))
}

/// True when `v` is a simple quoted scalar (`"01234"`) whose quotes must be kept to preserve its string type.
pub(crate) fn is_preserved_quoted(v: &str) -> bool {
    let b = v.as_bytes();
    v.len() >= 2
        && (b[0] == b'"' || b[0] == b'\'')
        && b[v.len() - 1] == b[0]
        && !v[1..v.len() - 1].contains(['"', '\'', '\n', '\\'])
        && is_ambiguous_scalar(&v[1..v.len() - 1])
}

/// Frontmatter keys that `NoteFrontmatter` stores in typed fields.
pub(crate) fn is_known_key(key: &str) -> bool {
    matches!(
        key,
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
}
