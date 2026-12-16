/**
 * Languages offered in the code block picker (AFFiNE parity item 3d). These are
 * the grammars of lowlight's `common` set, which is what codeHighlight.ts
 * loads. The value is what goes after the ``` fence in the note, so it must be
 * a highlight.js name or alias. A fence language not in this list is kept
 * verbatim and still offered (see languageOptions).
 */
export const CODE_LANGUAGES: ReadonlyArray<{ value: string; label: string }> = [
  { value: "", label: "Plain text" },
  { value: "bash", label: "Bash / Shell" },
  { value: "c", label: "C" },
  { value: "cpp", label: "C++" },
  { value: "csharp", label: "C#" },
  { value: "css", label: "CSS" },
  { value: "diff", label: "Diff" },
  { value: "go", label: "Go" },
  { value: "graphql", label: "GraphQL" },
  { value: "xml", label: "HTML / XML" },
  { value: "ini", label: "INI / TOML" },
  { value: "java", label: "Java" },
  { value: "javascript", label: "JavaScript" },
  { value: "json", label: "JSON" },
  { value: "kotlin", label: "Kotlin" },
  { value: "less", label: "Less" },
  { value: "lua", label: "Lua" },
  { value: "makefile", label: "Makefile" },
  { value: "markdown", label: "Markdown" },
  { value: "objectivec", label: "Objective-C" },
  { value: "perl", label: "Perl" },
  { value: "php", label: "PHP" },
  { value: "python", label: "Python" },
  { value: "r", label: "R" },
  { value: "ruby", label: "Ruby" },
  { value: "rust", label: "Rust" },
  { value: "scss", label: "SCSS" },
  { value: "sql", label: "SQL" },
  { value: "swift", label: "Swift" },
  { value: "typescript", label: "TypeScript" },
  { value: "vbnet", label: "VB.NET" },
  { value: "wasm", label: "WebAssembly" },
  { value: "yaml", label: "YAML" },
];

/** Picker options; a stored language outside the list (an alias like `ts`, or `mermaid`) is kept as an extra option. */
export function languageOptions(current: string): ReadonlyArray<{ value: string; label: string }> {
  if (!current || CODE_LANGUAGES.some((l) => l.value === current)) return CODE_LANGUAGES;
  return [...CODE_LANGUAGES, { value: current, label: current }];
}
