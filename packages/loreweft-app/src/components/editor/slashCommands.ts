import { BASIC_SLASH_COMMANDS } from "./slashCommandsBasic";
import { BLOCK_SLASH_COMMANDS } from "./slashCommandsBlocks";

export type { MediaUploadKind, SlashCommandItem } from "./slashCommandTypes";

export const SLASH_COMMANDS = [...BASIC_SLASH_COMMANDS, ...BLOCK_SLASH_COMMANDS];
