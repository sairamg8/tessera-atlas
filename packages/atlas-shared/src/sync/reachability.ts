import { readAndroidNetworkOnline, type AtlasWindowGlobals } from "../nativePlatform.ts";
import type { ReachabilityStatus } from "./types.ts";

export interface ReachabilityOptions {
  probeUrl?: string;
  probeCooldownMs?: number;
  probeTimeoutMs?: number;
  probeFn?: (signal: AbortSignal) => Promise<boolean>;
}

const DEFAULT_PROBE_URL = "https://www.googleapis.com/generate_204";

interface NetworkConnectivityDetail {
  online: boolean;
  validated?: boolean;
  metered?: boolean;
  transport?: string | null;
}

interface ExtendedAtlasGlobals extends AtlasWindowGlobals {
  __atlasNetworkStatus?: NetworkConnectivityDetail;
}

export class ReachabilityMonitor {
  private status: ReachabilityStatus;
  private listeners = new Set<(status: ReachabilityStatus) => void>();
  private lastProbeAt = 0;
  private inflightProbe: Promise<ReachabilityStatus> | null = null;
  private consecutiveProbeFails = 0;
  private readonly probeUrl: string;
  private readonly probeCooldownMs: number;
  private readonly probeTimeoutMs: number;
  private readonly probeFn?: (signal: AbortSignal) => Promise<boolean>;
  private unbindFns: Array<() => void> = [];

  constructor(opts: ReachabilityOptions = {}) {
    this.probeUrl = opts.probeUrl ?? DEFAULT_PROBE_URL;
    this.probeCooldownMs = opts.probeCooldownMs ?? 10_000;
    this.probeTimeoutMs = opts.probeTimeoutMs ?? 4_500;
    this.probeFn = opts.probeFn;
    this.status = this.readInitialStatus();
    this.bindPlatformEvents();
  }

  private readInitialStatus(): ReachabilityStatus {
    const g = typeof window !== "undefined" ? (window as unknown as ExtendedAtlasGlobals) : null;
    const nativeCached = g?.__atlasNetworkStatus;
    const androidOnline = readAndroidNetworkOnline();
    const browserOnline = typeof navigator !== "undefined" ? navigator.onLine !== false : true;
    const online =
      nativeCached !== undefined
        ? Boolean(nativeCached.online)
        : androidOnline !== null
        ? androidOnline
        : browserOnline;
    const validated =
      nativeCached?.validated !== undefined ? Boolean(nativeCached.validated) : online;
    return {
      online: online && validated,
      validated,
      state: online && validated ? "online" : "offline",
      metered: Boolean(nativeCached?.metered),
      transport: nativeCached?.transport ?? null,
      checkedAt: Date.now(),
      lastProbeOkAt: online && validated ? Date.now() : null,
    };
  }

  private bindPlatformEvents(): void {
    if (typeof window === "undefined") return;
    const onOnline = () => {
      void this.refresh({ probe: true });
    };
    const onOffline = () => {
      this.applyUpdate({
        online: false,
        validated: false,
        state: "offline",
        checkedAt: Date.now(),
      });
    };
    const onNativeCustom = (ev: Event) => {
      const detail = (ev as CustomEvent<NetworkConnectivityDetail>).detail;
      if (detail) this.handleNativeSignal(detail);
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("atlas:network-change", onNativeCustom);

    const g = window as unknown as ExtendedAtlasGlobals;
    const prevHook = g.__atlasOnConnectivity;
    const hook = (detail: NetworkConnectivityDetail) => {
      prevHook?.(detail);
      this.handleNativeSignal(detail);
    };
    g.__atlasOnConnectivity = hook;

    this.unbindFns.push(
      () => window.removeEventListener("online", onOnline),
      () => window.removeEventListener("offline", onOffline),
      () => window.removeEventListener("atlas:network-change", onNativeCustom),
      () => {
        if (g.__atlasOnConnectivity === hook) {
          g.__atlasOnConnectivity = prevHook;
        }
      }
    );
  }

  handleNativeSignal(detail: NetworkConnectivityDetail): void {
    if (typeof window !== "undefined") {
      (window as unknown as ExtendedAtlasGlobals).__atlasNetworkStatus = detail;
    }
    const online = Boolean(detail.online) && detail.validated !== false;
    this.applyUpdate({
      online,
      validated: detail.validated !== false && Boolean(detail.online),
      state: online ? "online" : "offline",
      metered: Boolean(detail.metered),
      transport: detail.transport ?? null,
      checkedAt: Date.now(),
      lastProbeOkAt: online ? Date.now() : this.status.lastProbeOkAt,
    });
  }

  getStatus(): ReachabilityStatus {
    return { ...this.status };
  }

  noteNetworkSuccess(): void {
    this.consecutiveProbeFails = 0;
    const now = Date.now();
    this.applyUpdate({
      online: true,
      validated: true,
      state: "online",
      checkedAt: now,
      lastProbeOkAt: now,
    });
  }

  noteNetworkFailure(): void {
    this.consecutiveProbeFails += 1;
    // Hysteresis: two consecutive failures or browser offline flips state to offline
    const browserOffline = typeof navigator !== "undefined" && navigator.onLine === false;
    const androidOnline = readAndroidNetworkOnline();
    if (browserOffline || androidOnline === false || this.consecutiveProbeFails >= 2) {
      this.applyUpdate({
        online: false,
        validated: false,
        state: "offline",
        checkedAt: Date.now(),
      });
    } else {
      void this.refresh({ probe: true });
    }
  }

  async refresh(opts: { probe?: boolean; force?: boolean } = {}): Promise<ReachabilityStatus> {
    const g = typeof window !== "undefined" ? (window as unknown as ExtendedAtlasGlobals) : null;
    const nativeCached = g?.__atlasNetworkStatus;
    const androidOnline = readAndroidNetworkOnline();
    const browserOnline = typeof navigator !== "undefined" ? navigator.onLine !== false : true;
    const baseOnline =
      nativeCached !== undefined
        ? Boolean(nativeCached.online) && nativeCached.validated !== false
        : androidOnline !== null
        ? androidOnline
        : browserOnline;
    if (!baseOnline) {
      this.consecutiveProbeFails = Math.max(1, this.consecutiveProbeFails);
      this.applyUpdate({
        online: false,
        validated: false,
        state: "offline",
        checkedAt: Date.now(),
      });
      return this.getStatus();
    }

    if (!opts.probe) {
      if (!this.status.online && baseOnline) {
        this.applyUpdate({ online: true, validated: true, state: "online", checkedAt: Date.now() });
      }
      return this.getStatus();
    }

    const now = Date.now();
    if (!opts.force && now - this.lastProbeAt < this.probeCooldownMs) {
      return this.getStatus();
    }
    if (this.inflightProbe) return this.inflightProbe;

    this.lastProbeAt = now;
    this.applyUpdate({ state: "probing" });
    this.inflightProbe = this.executeProbe()
      .then((ok) => {
        if (ok) {
          this.consecutiveProbeFails = 0;
          this.applyUpdate({
            online: true,
            validated: true,
            state: "online",
            checkedAt: Date.now(),
            lastProbeOkAt: Date.now(),
          });
        } else {
          this.consecutiveProbeFails += 1;
          this.applyUpdate({
            online: false,
            validated: false,
            state: "offline",
            checkedAt: Date.now(),
          });
        }
        return this.getStatus();
      })
      .finally(() => {
        this.inflightProbe = null;
      });
    return this.inflightProbe;
  }

  private async executeProbe(): Promise<boolean> {
    const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ac ? setTimeout(() => ac.abort(), this.probeTimeoutMs) : null;
    try {
      if (this.probeFn && ac) {
        return await this.probeFn(ac.signal);
      }
      if (typeof fetch !== "function") return true;
      await fetch(this.probeUrl, {
        method: "HEAD",
        mode: "no-cors",
        cache: "no-store",
        signal: ac?.signal,
      });
      return true;
    } catch {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private applyUpdate(patch: Partial<ReachabilityStatus>): void {
    const next: ReachabilityStatus = { ...this.status, ...patch };
    const changed =
      next.online !== this.status.online ||
      next.validated !== this.status.validated ||
      next.state !== this.status.state ||
      next.metered !== this.status.metered ||
      next.transport !== this.status.transport;
    this.status = next;
    if (changed) {
      for (const fn of Array.from(this.listeners)) {
        fn({ ...this.status });
      }
    }
  }

  subscribe(listener: (status: ReachabilityStatus) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  destroy(): void {
    for (const unbind of this.unbindFns) unbind();
    this.unbindFns = [];
    this.listeners.clear();
  }
}
