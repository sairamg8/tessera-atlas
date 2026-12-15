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

    while i < bytes.len() {
        let at_line_start = i == 0 || bytes[i - 1] == b'\n';
        if at_line_start {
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
            // B-38: a code span opens with a run of N backticks and closes at the next run of exactly N
            // on the same line; an unmatched run is literal text (so `[[Link]]` after it still counts).
            let mut n = 0;
            while i + n < bytes.len() && bytes[i + n] == b'`' {
                n += 1;
            }
            let mut j = i + n;
            let mut close = None;
            while j < bytes.len() && bytes[j] != b'\n' {
                if bytes[j] == b'`' {
                    let mut m = 0;
                    while j + m < bytes.len() && bytes[j + m] == b'`' {
                        m += 1;
                    }
                    if m == n {
                        close = Some(j + m);
                        break;
                    }
                    j += m;
                } else {
                    j += 1;
                }
            }
            i = close.unwrap_or(i + n);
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
                    // `\|` is how Obsidian escapes the alias separator inside Markdown tables.
                    let (left, alias) = match inner.split_once('|') {
                        Some((l, a)) => (
                            l.trim_end_matches('\\').trim(),
                            Some(a.trim().to_string()).filter(|a| !a.is_empty()),
                        ),
                        None => (inner.trim(), None),
                    };
                    let (target, heading) = match left.split_once('#') {
                        Some((t, h)) => (
                            t.trim().to_string(),
                            Some(h.trim().to_string()).filter(|h| !h.is_empty()),
                        ),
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
            // No closing `]]` anywhere after this point, so no later `[[` can close either.
            // Stopping here keeps pathological input (many unclosed `[[`) linear instead of O(n^2).
            break;
        }
        i += 1;
    }

    links
}

#[cfg(test)]
#[path = "links_tests.rs"]
mod tests;
