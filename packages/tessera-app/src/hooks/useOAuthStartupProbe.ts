import { useEffect } from "react";
import {
  fetchLocalOAuthStatus,
  refreshLocalOAuthTokenWithStatus,
} from "../services/storage";
import type { PersistenceCtx } from "./persistenceCtx";

export function useOAuthStartupProbe(ctx: PersistenceCtx) {
  const { setOauthStatusReady, setDriveMeta, setLocalOAuthConfigured, oauthTokenRef } = ctx;
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const status = await fetchLocalOAuthStatus();
        if (!active) return;
        setLocalOAuthConfigured(status.configured);
        if (status.clientId) setDriveMeta((m) => (m.clientId === status.clientId ? m : { ...m, clientId: status.clientId || m.clientId }));
        if (status.hasRefreshToken) {
          const { token: refreshed, revoked } = await refreshLocalOAuthTokenWithStatus();
          if (!active) return;
          if (refreshed) {
            oauthTokenRef.current = { accessToken: refreshed.accessToken, expiresAt: refreshed.expiresAt };
            setDriveMeta((m) => ({ ...m, connected: true, accountEmail: refreshed.email ?? m.accountEmail }));
          } else if (revoked) {
            oauthTokenRef.current = null;
            setDriveMeta((m) => (m.connected ? { ...m, connected: false } : m));
          }
        } else if (status.configured) {
          oauthTokenRef.current = null;
          setDriveMeta((m) => (m.connected ? { ...m, connected: false } : m));
        }
      } catch {
        // Ignore OAuth startup probe failure in offline/static mode
      } finally {
        if (active) setOauthStatusReady(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);
}
