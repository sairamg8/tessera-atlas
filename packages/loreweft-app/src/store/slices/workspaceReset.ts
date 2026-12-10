import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";

import { createWorkspaceDemoClearActions } from "./workspaceDemoClearActions.ts";
import { createWorkspaceBlankResetActions } from "./workspaceBlankResetActions.ts";
import { createWorkspaceFactoryResetActions } from "./workspaceFactoryResetActions.ts";

export function createWorkspaceResetActions(
  set: VaultSet,
  get: VaultGet
): Pick<
  VaultStore,
  "deleteAllDemoData" | "resetActiveWorkspaceToBlank" | "factoryResetAllWorkspaces"
> {
  return {
    ...createWorkspaceDemoClearActions(set, get),
    ...createWorkspaceBlankResetActions(set, get),
    ...createWorkspaceFactoryResetActions(set, get),
  };
}
