/**
 * Split point for code grammars: codeHighlight.ts loads this module with a
 * dynamic import, so lowlight's ~35 `common` grammars land in their own chunk
 * and are fetched only when a note contains a code block.
 */
export { common } from "lowlight";
