/// Represents an extracted Obsidian-compatible wikilink or embed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WikiLink {
    pub target: String,
    pub heading: Option<String>,
    pub alias: Option<String>,
    pub is_embed: bool,
}

/// Extracts all `[[Target]]`, `[[Target|Alias]]`, `[[Target#Heading]]`, and `![[Embed]]` links,
/// skipping fenced code blocks (```) and inline code spans (`...`).
pub fn extract_wikilinks(markdown: &str) -> Vec<WikiLink> {
    let bytes = markdown.as_bytes();
    let mut links = Vec::new();
    let mut i = 0;
    let mut fence_char: Option<(u8, usize)> = None;
    let mut in_inline_code = false;

    while i < bytes.len() {
        let at_line_start = i == 0 || bytes[i - 1] == b'\n';
        if at_line_start && !in_inline_code {
            let mut j = i;
            let mut spaces = 0;
            while j < bytes.len() && bytes[j] == b' ' && spaces < 3 {
                j += 1;
                spaces += 1;
            }
            if j < bytes.len() && (bytes[j] == b'`' || bytes[j] == b'~') {
                let ch = bytes[j];
                let mut run = 0;
                while j + run < bytes.len() && bytes[j + run] == ch {
                    run += 1;
                }
                if run >= 3 {
                    if let Some((fch, flen)) = fence_char {
                        if fch == ch && run >= flen && !markdown[j + run..].split('\n').next().unwrap_or("").chars().any(|c| !c.is_whitespace()) {
                            fence_char = None;
                        }
                    } else if ch == b'~' || !markdown[j + run..].split('\n').next().unwrap_or("").contains('`') {
                        fence_char = Some((ch, run));
                    }
                    while i < bytes.len() && bytes[i] != b'\n' {
                        i += 1;
                    }
                    continue;
                }
            }
        }
        if fence_char.is_some() {
            i += 1;
            continue;
        }
        if bytes[i] == b'`' {
            in_inline_code = !in_inline_code;
            i += 1;
            continue;
        }
        if in_inline_code {
            if bytes[i] == b'\n' {
                in_inline_code = false;
            }
            i += 1;
            continue;
        }

        let is_embed =
            bytes[i] == b'!' && i + 4 < bytes.len() && bytes[i + 1] == b'[' && bytes[i + 2] == b'[';
        let is_link = i + 3 < bytes.len() && bytes[i] == b'[' && bytes[i + 1] == b'[';

        if is_embed || is_link {
            let start = if is_embed { i + 3 } else { i + 2 };
            if let Some(rel_end) = markdown[start..].find("]]") {
                let inner = &markdown[start..start + rel_end];
                if let Some(nested_open) = inner.rfind("[[") {
                    i = start + nested_open;
                    continue;
                }
                if !inner.is_empty() && !inner.contains('\n') {
                    let (left, alias) = match inner.split_once('|') {
                        Some((l, a)) => (l.trim(), Some(a.trim().to_string())),
                        None => (inner.trim(), None),
                    };
                    let (target, heading) = match left.split_once('#') {
                        Some((t, h)) => (t.trim().to_string(), Some(h.trim().to_string())),
                        None => (left.to_string(), None),
                    };
                    if !target.is_empty() {
                        links.push(WikiLink {
                            target,
                            heading,
                            alias,
                            is_embed,
                        });
                    }
                }
                i = start + rel_end + 2;
                continue;
            }
        }
        i += 1;
    }

    links
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_links_and_ignores_code_blocks() {
        let md = "See [[Google Drive E2EE Sync]], `[[Ignored Inline]]`, [[Local-First Software|Local First]], [[Arch#Storage]], and ![[diagram.png]].\n```rust\n// [[Ignored Fenced]]\n```\nAfter [[Valid After]].";
        let links = extract_wikilinks(md);
        assert_eq!(links.len(), 5);
        assert_eq!(links[0].target, "Google Drive E2EE Sync");
        assert_eq!(links[1].alias.as_deref(), Some("Local First"));
        assert_eq!(links[2].heading.as_deref(), Some("Storage"));
        assert!(links[3].is_embed);
        assert_eq!(links[3].target, "diagram.png");
        assert_eq!(links[4].target, "Valid After");
    }
}
