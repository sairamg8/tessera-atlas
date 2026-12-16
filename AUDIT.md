# Audit notes — 2026-12-15 (corrected and extended after the 38-finding bug hunt)

## Fixed (each verified by a test or a compile/type check)
- **Frontmatter data loss** — unknown YAML block lists / nested maps (`aliases:`, `cssclasses:`, `author:` …) were dropped or flattened on the first save. Now preserved verbatim (`loreweft-core/yaml.rs`, `frontmatter.rs`).
- **Attachment save** re-hashed every file in `Assets/` on every save (O(N²) I/O); now only same-size files are hashed.
- **`save_attachment_at_rel_path`** could write into `.loreweft/` or hidden paths; now rejected.
- **Wikilinks** — 100k unclosed `[[` took ~21 s (O(n²)); `[[A\|B]]` (table escape) and empty alias/heading handled.
- **Vault scan** — one unreadable entry aborted the whole listing; `.MD` notes were ignored.
- **Tauri**: stale `previous_rel_path` could delete a different note; executable/script files are no longer opened by the OS opener; Windows opener no longer goes through `cmd /C start` (shell metacharacters in file names); zombie opener processes reaped; 1 GiB import cap; skipped notes are logged.
- **OAuth/prod server**: Host/Origin check (DNS-rebinding / cross-site token reads), 64 KiB body cap, unhandled stream error could crash the server, no error-message leak, `X-Frame-Options`/`Referrer-Policy`.
- **Service worker**: 206 responses broke `cache.put`; background revalidation now keeps the worker alive; cache name bumped.
- **UI**: Alt+1/Alt+2 failed on macOS/AZERTY (now also matches `e.code`); repeated identical toasts vanished early; toast announced to screen readers; unified search had no button (keyboard-only) — added; palette: multi-term search, keyboard scroll-into-view, empty state, IME-safe Enter, listbox roles; wrong-password detection no longer depends on `DOMException`.
- **300-line limit**: `loreweft-core` split (`sha256.rs`, `yaml.rs`, `vault_ops.rs`, `*_tests.rs`); all files there are < 300.

## Deferred (needs a decision or a way to run the app)
- **Tauri `csp: null`** (`tauri.conf.json`) — no CSP while `withGlobalTauri` exposes vault commands. Needs testing with Excalidraw/Drive/fonts before enabling.
- **Files over 300 lines** (run `node scripts/check-file-lines.mjs`): `AtlasShell.tsx` (688), `vault_commands.rs`, `desktop_alarms.rs`, `oauth/storage.rs`, `lib.rs`, `platform_commands.rs`, `oauth/http.rs`, many in `packages/*`. `atlasShellCharacterization.test.ts` pins strings inside `AtlasShell.tsx`, so split together with that test.
- **PWA offline first load**: hashed build assets are not precached (only cached after a controlled load).
- **E2EE perf**: a fresh PBKDF2 (250k) runs for every encrypted blob; consider one derived key per sync with unique IVs, and 600k iterations for new envelopes.

## Corrections to the claims above (B-33)
- "Windows opener no longer goes through `cmd /C start`": true for `open_path_in_os`; the OAuth launcher still did and now uses `rundll32 url.dll,FileProtocolHandler` (B-24).
- "206 responses broke `cache.put`" was fixed only in `apps/web/public/sw.js`; `packages/tessera-app/public/sw.js` now has the same fix and both bound their cache (B-27).
- "Frontmatter data loss ... preserved verbatim" did not hold for indented prose lines and quoted numeric/bool scalars; fixed in B-19/B-20. CRLF line endings and the UTF-8 BOM are now kept on save (2026-12-16). Still lossy: indented lines after known keys, `#tag` prefixes in YAML tags (stripped on purpose).
- The 1 GiB cap applied only to file import; in-memory attachment/media payloads are now capped at 256 MiB (B-16, B-12).
- "client_secret never enters browser bundles" was true of the web bundle but the native binary embedded it; B-01 removed it, but 2026-12-16 it was put back on purpose: the Google device flow needs `client_secret` on `/token` and refresh, and Google treats installed-app secrets as non-confidential. Rotate the previously exposed secret.
- CSP is now enabled (`tauri.conf.json`), fonts and Excalidraw assets are bundled, IPC commands are limited to opened/registered workspaces (B-06, B-26). Not yet exercised in a GUI run.

## Fixed in the bug-hunt pass (2026-12-15)
B-01 B-02 B-03 B-04 B-05 B-06 B-07 B-09 B-10 B-11 B-12 B-13 B-14 B-15 B-16 B-17 B-18 B-19 B-20(partial: CRLF/BOM done 2026-12-16) B-21 B-22 B-24(OAuth launcher) B-25 B-26 B-27 B-28 B-29(partial) B-30 B-34 B-35 B-36(partial) B-37 B-38(alarm delay).

## Intentionally unchanged / still open
- B-23: WON'T FIX. Google rejects `drive.appdata` in the device flow (`invalid_scope`), so device-flow tokens keep `drive.file` only and the appDataFolder fallback serves PKCE tokens only. (A 2026-12-16 attempt to add the scope broke sign-in and was reverted.)
- B-08: fixed 2026-12-16; tokens live in the OS keyring (0600 file only when no keyring answers). The sync passphrase stays optional and is labelled "NOT encrypted" when unset.
- B-24: fixed 2026-12-16 (tauri-plugin-single-instance on Windows; alarm WAV via hidden PowerShell). Not compiled for Windows yet.
- B-31: fixed; Tessera files over 25 MB are refused with a message instead of becoming metadata-only stubs.
- B-32: the oversized-file split is tracked by `node scripts/check-file-lines.mjs`.
- B-03: fixed 2026-12-16; outside edits are polled every 4 s, clean notes reload, notes with unsaved edits open a Disk-vs-yours conflict dialog; the disk copy is still kept in `.loreweft/conflicts/` on overwrite.
- B-10/B-11: Settings > Backup now lists and restores the automatic snapshot copies and shows kept damaged files.
- B-36: commands are async. Lazy note bodies: WON'T FIX (user decision 2026-12-16) - search, backlinks and graph need every body, a save before a body loads could write an empty note, and 5k notes load fine.
- B-32: Rust fully split (all <300); TS 2 files split; 56 files still over limit (React components/stateful slices/CSS/Android).
