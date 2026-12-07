import { createContext, useContext } from "react";

export const LoreweftPaneActiveContext = createContext<boolean>(true);

export function useLoreweftPaneActive(): boolean {
  return useContext(LoreweftPaneActiveContext);
}
