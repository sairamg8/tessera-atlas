// Unit tests for links.rs (kept out of the source file for the 300-line limit).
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

#[test]
fn handles_escaped_pipe_and_empty_parts() {
    let links = extract_wikilinks("| [[Note\\|Shown]] | [[Plain|]] | [[Head#]] |");
    assert_eq!(links[0].target, "Note");
    assert_eq!(links[0].alias.as_deref(), Some("Shown"));
    assert_eq!(links[1].target, "Plain");
    assert_eq!(links[1].alias, None);
    assert_eq!(links[2].target, "Head");
    assert_eq!(links[2].heading, None);
}

#[test]
fn many_unclosed_openers_do_not_blow_up() {
    let input = "[[".repeat(200_000);
    let start = std::time::Instant::now();
    assert!(extract_wikilinks(&input).is_empty());
    assert!(start.elapsed().as_secs() < 2);
    assert_eq!(extract_wikilinks("[[a]] [[ unclosed").len(), 1);
}

#[test]
fn b38_lone_backtick_does_not_hide_following_links_and_double_backtick_spans_work() {
    let l = extract_wikilinks("it`s [[Alpha]] ok");
    assert_eq!(l.len(), 1, "{l:?}");
    let l = extract_wikilinks("``code ` [[Hidden]]`` and [[Shown]]");
    assert_eq!(l.len(), 1, "{l:?}");
}
