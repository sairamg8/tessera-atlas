import { Component, type ErrorInfo, type ReactNode, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/newsreader";
import "@fontsource-variable/newsreader/wght-italic.css";
import "@fontsource-variable/nunito-sans";
import "@fontsource-variable/plus-jakarta-sans";
import "@atlas/theme/tokens.css";
import "./styles/atlas.css";
import "@tessera/module/styles/app.css";
import "@loreweft/module/styles/themes.css";
import { AtlasShell } from "./AtlasShell";
import { installTestFaultHook } from "./testFaultHook";

if (import.meta.env.DEV || (typeof window !== "undefined" && (window as unknown as { __ATLAS_ENABLE_TEST_HOOK__?: boolean }).__ATLAS_ENABLE_TEST_HOOK__)) {
  installTestFaultHook(window);
}

class AtlasErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Tessera Atlas render error:", error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            padding: 24,
            fontFamily: "system-ui, sans-serif",
            background: "#1f2023",
            color: "#e4e2dc",
            minHeight: "100dvh"
          }}
        >
          <h2 style={{ marginTop: 0 }}>Tessera Atlas hit a startup error</h2>
          <pre
            style={{
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              background: "#151c2c",
              padding: 12,
              borderRadius: 8,
              border: "1px solid rgba(255,255,255,0.12)"
            }}
          >
            {this.state.error.message}
            {"\n"}
            {this.state.error.stack}
          </pre>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              marginTop: 12,
              padding: "8px 16px",
              borderRadius: 8,
              border: "none",
              background: "#4f46e5",
              color: "#fff",
              fontWeight: 600,
              cursor: "pointer"
            }}
          >
            Reload App
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AtlasErrorBoundary>
      <AtlasShell />
    </AtlasErrorBoundary>
  </StrictMode>
);

const isTauriNative =
  typeof window !== "undefined" && ("__TAURI__" in window || "__TAURI_INTERNALS__" in window);

if (import.meta.env.PROD && !isTauriNative && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}
