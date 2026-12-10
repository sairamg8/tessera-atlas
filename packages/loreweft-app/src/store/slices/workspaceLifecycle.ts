import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";

import { createWorkspaceInitActions } from "./workspaceInitActions.ts";
import { createWorkspaceCreateOpenActions } from "./workspaceCreateOpenActions.ts";
import { createWorkspaceManageActions } from "./workspaceManageActions.ts";

export function createWorkspaceLifecycleActions(
  set: VaultSet,
  get: VaultGet
): Pick<
  VaultStore,
  | "initWorkspaces"
  | "initDesktopVault"
  | "createWorkspace"
  | "openLocalFolderWorkspace"
  | "openLocalVault"
  | "updateWorkspaceMeta"
  | "removeWorkspaceFromList"
  | "revealActiveWorkspaceInOs"
> {
  return {
    ...createWorkspaceInitActions(set, get),
    ...createWorkspaceCreateOpenActions(set, get),
    ...createWorkspaceManageActions(set, get),
  };
}
