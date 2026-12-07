import type { VaultGet, VaultSet, VaultStore } from "../vaultTypes.ts";
import { createWorkspaceLifecycleActions } from "./workspaceLifecycle.ts";
import { createWorkspaceResetActions } from "./workspaceReset.ts";
import { createSwitchWorkspaceAction } from "./workspaceSwitch.ts";

export function createWorkspaceSlice(
  set: VaultSet,
  get: VaultGet
): Pick<
  VaultStore,
  | "initWorkspaces"
  | "initDesktopVault"
  | "createWorkspace"
  | "openLocalFolderWorkspace"
  | "openLocalVault"
  | "switchWorkspace"
  | "updateWorkspaceMeta"
  | "removeWorkspaceFromList"
  | "revealActiveWorkspaceInOs"
  | "deleteAllDemoData"
  | "resetActiveWorkspaceToBlank"
  | "factoryResetAllWorkspaces"
> {
  return {
    ...createWorkspaceLifecycleActions(set, get),
    switchWorkspace: createSwitchWorkspaceAction(set, get),
    ...createWorkspaceResetActions(set, get),
  };
}
