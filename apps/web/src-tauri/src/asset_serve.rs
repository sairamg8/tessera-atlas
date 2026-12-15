//! Shared file responder for the custom URI schemes (B-25): honours a single HTTP `Range`
//! so `<video>`/`<audio>` seeking and large PDFs read only the bytes they ask for.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

/// Parses `bytes=a-b`, `bytes=a-` or `bytes=-n` against a file of `len` bytes.
/// `None` = no/unsupported header (serve the whole file); `Some(Err(()))` = unsatisfiable.
pub(crate) fn parse_range(header: Option<&str>, len: u64) -> Option<Result<(u64, u64), ()>> {
    let spec = header?.trim().strip_prefix("bytes=")?;
    if spec.contains(',') {
        return None;
    }
    let (a, b) = spec.split_once('-')?;
    let (start, end) = if a.is_empty() {
        let n: u64 = b.parse().ok()?;
        if n == 0 || len == 0 {
            return Some(Err(()));
        }
        (len.saturating_sub(n), len - 1)
    } else {
        let start: u64 = a.parse().ok()?;
        let end = if b.is_empty() { len.saturating_sub(1) } else { b.parse::<u64>().ok()?.min(len.saturating_sub(1)) };
        (start, end)
    };
    if len == 0 || start >= len || start > end {
        return Some(Err(()));
    }
    Some(Ok((start, end)))
}

pub(crate) fn file_response(
    path: &Path,
    mime: &str,
    range_header: Option<&str>,
    not_found: &str,
) -> tauri::http::Response<Vec<u8>> {
    let err = |status: u16, msg: &str| {
        tauri::http::Response::builder()
            .status(status)
            .header("Content-Type", "text/plain; charset=utf-8")
            .header("X-Content-Type-Options", "nosniff")
            .body(msg.as_bytes().to_vec())
            .unwrap()
    };
    let Ok(mut file) = File::open(path) else { return err(404, not_found) };
    let Ok(len) = file.metadata().map(|m| m.len()) else { return err(404, not_found) };

    let mut builder = tauri::http::Response::builder()
        .header("Content-Type", mime)
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "no-cache")
        .header("Accept-Ranges", "bytes");
    if mime == "image/svg+xml" {
        builder = builder.header("Content-Security-Policy", "sandbox");
    }

    let (status, start, end) = match parse_range(range_header, len) {
        None => (200, 0, len.saturating_sub(1)),
        Some(Ok((s, e))) => (206, s, e),
        Some(Err(())) => {
            return tauri::http::Response::builder()
                .status(416)
                .header("Content-Range", format!("bytes */{}", len))
                .body(Vec::new())
                .unwrap();
        }
    };
    let want = if len == 0 { 0 } else { end - start + 1 };
    let mut buf = Vec::with_capacity(want as usize);
    if file.seek(SeekFrom::Start(start)).is_err() || file.take(want).read_to_end(&mut buf).is_err() {
        return err(404, not_found);
    }
    if status == 206 {
        builder = builder.header("Content-Range", format!("bytes {}-{}/{}", start, end, len));
    }
    builder.status(status).body(buf).unwrap()
}

#[cfg(test)]
mod tests {
    use super::parse_range;

    #[test]
    fn range_parsing() {
        assert_eq!(parse_range(None, 100), None);
        assert_eq!(parse_range(Some("bytes=0-9"), 100), Some(Ok((0, 9))));
        assert_eq!(parse_range(Some("bytes=90-"), 100), Some(Ok((90, 99))));
        assert_eq!(parse_range(Some("bytes=-10"), 100), Some(Ok((90, 99))));
        assert_eq!(parse_range(Some("bytes=0-500"), 100), Some(Ok((0, 99))));
        assert_eq!(parse_range(Some("bytes=100-"), 100), Some(Err(())));
        assert_eq!(parse_range(Some("bytes=0-1,5-6"), 100), None);
    }
}
