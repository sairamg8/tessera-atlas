export interface AtlasTestFaultHook {
  injectInvokeError: (cmdPattern: string, message?: string) => void;
  fillLocalStorage: (targetBytes?: number) => number;
  clearFaults: () => void;
}

const QUOTA_TEST_KEY = "__atlas_test_quota_filler__";

export function installTestFaultHook(win: Window & typeof globalThis = window): AtlasTestFaultHook {
  const w = win as unknown as {
    __TAURI_INTERNALS__?: { invoke?: (cmd: string, args?: unknown) => Promise<unknown> };
    __test?: AtlasTestFaultHook;
  };
  let origInvoke: ((cmd: string, args?: unknown) => Promise<unknown>) | null = null;
  const injectedErrors = new Map<string, string>();

  const hook: AtlasTestFaultHook = {
    injectInvokeError(cmdPattern: string, message = `Injected IO failure for ${cmdPattern}`) {
      injectedErrors.set(cmdPattern, message);
      if (w.__TAURI_INTERNALS__?.invoke && !origInvoke) {
        origInvoke = w.__TAURI_INTERNALS__.invoke;
        w.__TAURI_INTERNALS__.invoke = async (cmd: string, args?: unknown) => {
          for (const [pattern, errMsg] of injectedErrors.entries()) {
            if (cmd === pattern || cmd.includes(pattern)) {
              throw new Error(errMsg);
            }
          }
          return origInvoke!(cmd, args);
        };
      }
    },
    fillLocalStorage(targetBytes = 6 * 1024 * 1024): number {
      let written = 0;
      const chunk = "x".repeat(65_536);
      let idx = 0;
      try {
        while (written < targetBytes) {
          win.localStorage.setItem(`${QUOTA_TEST_KEY}${idx}`, chunk);
          written += chunk.length;
          idx += 1;
        }
      } catch {
        // QuotaExceededError reached as intended
      }
      return written;
    },
    clearFaults() {
      injectedErrors.clear();
      if (origInvoke && w.__TAURI_INTERNALS__) {
        w.__TAURI_INTERNALS__.invoke = origInvoke;
        origInvoke = null;
      }
      try {
        const keysToRemove: string[] = [];
        for (let i = 0; i < win.localStorage.length; i += 1) {
          const k = win.localStorage.key(i);
          if (k && k.startsWith(QUOTA_TEST_KEY)) keysToRemove.push(k);
        }
        for (const k of keysToRemove) win.localStorage.removeItem(k);
      } catch {
        // Ignore storage cleanup errors
      }
    },
  };

  w.__test = hook;
  return hook;
}
