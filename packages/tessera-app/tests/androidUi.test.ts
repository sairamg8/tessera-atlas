import test from "node:test";
import assert from "node:assert/strict";
import { detectAndroidUi } from "../src/hooks/useAndroidUi.ts";
import { getAndroidOsFontScale, triggerHaptic } from "../src/services/nativeBridge.ts";

function withMockWindow(mockWindow: Record<string, unknown> | undefined, fn: () => void) {
  const prev = (globalThis as { window?: unknown }).window;
  if (mockWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = mockWindow;
  }
  try {
    fn();
  } finally {
    if (prev === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prev;
    }
  }
}

test("detectAndroidUi returns false on regular desktop/web browsers", () => {
  withMockWindow({ location: { search: "" } }, () => {
    assert.equal(detectAndroidUi(), false);
  });
});

test("detectAndroidUi returns true on Capacitor native Android", () => {
  withMockWindow(
    {
      location: { search: "" },
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: { TesseraNative: {} }
      }
    },
    () => {
      assert.equal(detectAndroidUi(), true);
    }
  );
});

test("detectAndroidUi returns true on Tauri Android runtime", () => {
  withMockWindow(
    {
      location: { search: "" },
      __TAURI_INTERNALS__: { invoke: async () => null },
      TesseraAndroid: {}
    },
    () => {
      assert.equal(detectAndroidUi(), true);
    }
  );
});

test("detectAndroidUi returns true only when explicit ?android-ui=1 preview query is set", () => {
  withMockWindow({ location: { search: "?android-ui=1" } }, () => {
    assert.equal(detectAndroidUi(), true);
  });
  withMockWindow({ location: { search: "?android-ui=0" } }, () => {
    assert.equal(detectAndroidUi(), false);
  });
});

test("detectAndroidUi returns true on mobile phone viewports (<= 640px or <= 768px coarse)", () => {
  withMockWindow(
    {
      location: { search: "" },
      matchMedia: (query: string) => ({ matches: query.includes("640px") })
    },
    () => {
      assert.equal(detectAndroidUi(), true);
    }
  );
  withMockWindow(
    {
      location: { search: "" },
      matchMedia: (query: string) => ({ matches: query.includes("coarse") })
    },
    () => {
      assert.equal(detectAndroidUi(), true);
    }
  );
});

test("getAndroidOsFontScale clamps OS fontScale to [0.85, 1.35] and triggerHaptic routes styles", async () => {
  const hapticStyles: string[] = [];
  let reportedScale = 1.6;
  const prev = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        TesseraNative: {
          getFontScale: async () => ({ fontScale: reportedScale }),
          hapticFeedback: async ({ style }: { style: string }) => {
            hapticStyles.push(style);
          }
        }
      }
    }
  };
  try {
    assert.equal(await getAndroidOsFontScale(), 1.35);
    reportedScale = 0.6;
    assert.equal(await getAndroidOsFontScale(), 0.85);
    reportedScale = 1.15;
    assert.equal(await getAndroidOsFontScale(), 1.15);

    triggerHaptic("tick");
    triggerHaptic("confirm");
    triggerHaptic("warning");
    assert.deepEqual(hapticStyles, ["tick", "confirm", "warning"]);
  } finally {
    if (prev === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prev;
    }
  }
});
