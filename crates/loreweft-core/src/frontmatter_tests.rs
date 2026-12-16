// Unit tests for frontmatter.rs (kept out of the source file for the 300-line limit).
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

#[test]
fn preserves_unknown_block_lists_and_nested_maps() {
    let raw = "---\nid: n1\ntitle: T\naliases:\n  - Alpha\n  - Beta\nauthor:\n  name: Sam\n  url: https://x.io\ncssclasses:\n- wide\nstatus: done\n---\n\nbody\n";
    let note = parse_note(raw, "fb", "fb");
    assert_eq!(note.frontmatter.status, "done");
    let out = serialize_note(&note);
    assert!(out.contains("aliases:\n  - Alpha\n  - Beta\n"), "{out}");
    assert!(out.contains("author:\n  name: Sam\n  url: https://x.io\n"), "{out}");
    assert!(out.contains("cssclasses:\n- wide\n"), "{out}");
    // Idempotent: a second round trip yields identical output.
    assert_eq!(serialize_note(&parse_note(&out, "fb", "fb")), out);
}

#[test]
fn tolerates_trailing_space_after_opening_delimiter() {
    let note = parse_note("--- \nid: a\ntitle: B\n---\nx", "fb", "fb");
    assert_eq!(note.frontmatter.id, "a");
    assert_eq!(note.body, "x");
}

#[test]
fn user_multiline_property_values_are_still_quoted() {
    let mut note = parse_note("---\nid: a\n---\nx", "fb", "fb");
    note.frontmatter.extra.insert("memo".into(), "one\ntwo".into());
    let out = serialize_note(&note);
    assert!(out.contains("memo: \"one\\ntwo\""), "{out}");
}

#[test]
fn b19_block_scalar_with_colonless_indented_prose_is_not_treated_as_body() {
    let raw = "---\nid: n1\ntitle: T\ndescription: |\n  plain prose line\n  another line\n---\nbody";
    let note = parse_note(raw, "fb", "fb");
    assert_eq!(note.frontmatter.id, "n1");
    assert_eq!(note.body, "body");
    let out = serialize_note(&note);
    assert_eq!(out.matches("---\n").count(), 2, "frontmatter must not be duplicated: {out}");
}

#[test]
fn b20_quoted_numeric_and_bool_strings_round_trip() {
    let raw = "---\nid: n\ntitle: T\nzip: \"01234\"\nflag: \"true\"\nyear: 2020\n---\nb";
    let out = serialize_note(&parse_note(raw, "fb", "fb"));
    assert!(out.contains("zip: \"01234\"\n"), "{out}");
    assert!(out.contains("flag: \"true\"\n"), "{out}");
    assert!(out.contains("year: 2020\n"), "{out}");
}

#[test]
fn b20_indented_lines_after_known_key_do_not_become_top_level_keys() {
    let raw = "---\nid: n\ntitle: T\nicon:\n  foo: bar\n---\nb";
    let note = parse_note(raw, "fb", "fb");
    assert!(!note.frontmatter.extra.contains_key("foo"), "{:?}", note.frontmatter.extra);
}

#[test]
fn b20_nested_block_under_known_key_round_trips() {
    let raw = "---\nid: n\ntitle: T\nicon:\n  foo: bar\n  baz: 1\n---\nb";
    let note = parse_note(raw, "fb", "fb");
    assert_eq!(note.frontmatter.icon, None);
    let out = serialize_note(&note);
    assert!(out.contains("\nicon:\n  foo: bar\n  baz: 1\n"), "{out}");
    assert_eq!(out.matches("\nicon:").count(), 1);
    // A plain icon still wins and is written once.
    let plain = parse_note("---\nid: n\nicon: x\n---\nb", "n", "n");
    let out = serialize_note(&plain);
    assert_eq!(out.matches("\nicon:").count(), 1);
    assert!(out.contains("\nicon: x\n"));
}
