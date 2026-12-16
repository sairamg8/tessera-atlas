import type { TonePreset, ToneSettings } from "@tessera/core";

export interface AlarmStateSnapshot {
  ringing: boolean;
  remainingSec: number;
}

export class SoundEngineBase {
  protected ctx: AudioContext | null = null;
  protected ambientNodes: {
    noise: AudioBufferSourceNode;
    filter: BiquadFilterNode;
    gain: GainNode;
    drone: OscillatorNode;
    droneGain: GainNode;
  } | null = null;
  protected unlockBound = false;
  protected alarmLoopTimer: number | null = null;
  protected alarmCountdownTimer: number | null = null;
  protected alarmCustomAudio: HTMLAudioElement | null = null;
  protected previewAudio: HTMLAudioElement | null = null;
  protected previewOscillators = new Set<OscillatorNode>();
  protected alarmOscillators = new Set<OscillatorNode>();
  protected previewGen = 0;
  protected alarmGen = 0;
  protected alarmRinging = false;
  protected alarmEndsAtMs = 0;
  protected activeAlarmVolume = 0.85;
  protected alarmListeners = new Set<(state: AlarmStateSnapshot) => void>();
  sfxEnabled = true;
  ambientEnabled = false;

  constructor() {
    if (typeof window !== "undefined" && !this.unlockBound) {
      this.unlockBound = true;
      const unlock = () => {
        const ctx = this.ensureCtx();
        if (ctx && ctx.state === "suspended") {
          void ctx.resume().catch(() => {});
        }
      };
      window.addEventListener("pointerdown", unlock, { passive: true });
      window.addEventListener("keydown", unlock, { passive: true });
    }
  }

  protected ensureCtx(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (Ctx) this.ctx = new Ctx();
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  stopPreview(): void {
    this.previewGen += 1;
    if (this.previewAudio) {
      try {
        this.previewAudio.pause();
        this.previewAudio.currentTime = 0;
        this.previewAudio.src = "";
      } catch {
        // Ignore preview stop errors
      }
      this.previewAudio = null;
    }
    if (this.previewOscillators.size > 0) {
      for (const osc of this.previewOscillators) {
        try {
          osc.stop();
          osc.disconnect();
        } catch {
          // Ignore oscillator stop errors
        }
      }
      this.previewOscillators.clear();
    }
  }

  protected playToneSequence(
    type: OscillatorType,
    freqs: number[],
    duration: number,
    peakGain: number,
    stepSec: number,
    isAlarm = false,
    expectedGen?: number
  ): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const targetGen = expectedGen ?? (isAlarm ? this.alarmGen : this.previewGen);
    const isStillValid = () =>
      isAlarm
        ? this.alarmRinging && this.alarmGen === targetGen
        : this.previewGen === targetGen;

    const queuedAt = Date.now();
    const trigger = () => {
      if (!isStillValid() || ctx.state !== "running") return;
      if (!isAlarm && Date.now() - queuedAt > 1500) return;
      freqs.forEach((freq, idx) => {
        const now = ctx.currentTime + idx * stepSec;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(peakGain, now + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        if (isAlarm) {
          this.alarmOscillators.add(osc);
          osc.onended = () => {
            this.alarmOscillators.delete(osc);
          };
        } else {
          this.previewOscillators.add(osc);
          osc.onended = () => {
            this.previewOscillators.delete(osc);
          };
        }
        osc.start(now);
        osc.stop(now + duration + 0.03);
      });
    };
    if (ctx.state === "suspended") {
      void ctx.resume().then(trigger).catch(() => {});
    } else {
      trigger();
    }
  }

  protected notifyAlarmListeners(): void {
    const snapshot = this.getAlarmState();
    this.alarmListeners.forEach((listener) => {
      try {
        listener(snapshot);
      } catch {
        // Ignore subscriber errors
      }
    });
  }

  isAlarmRinging(): boolean {
    return this.alarmRinging;
  }

  getAlarmState(): AlarmStateSnapshot {
    if (!this.alarmRinging) return { ringing: false, remainingSec: 0 };
    const remainingSec = Math.max(0, Math.ceil((this.alarmEndsAtMs - Date.now()) / 1000));
    return { ringing: remainingSec > 0, remainingSec };
  }

  subscribeAlarmState(listener: (state: AlarmStateSnapshot) => void): () => void {
    this.alarmListeners.add(listener);
    listener(this.getAlarmState());
    return () => {
      this.alarmListeners.delete(listener);
    };
  }

  playPop(freq = 540, duration = 0.06): void {
    if (!this.sfxEnabled) return;
    const ctx = this.ensureCtx();
    if (!ctx || ctx.state !== "running") return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.32, now + duration);
    gain.gain.setValueAtTime(0.055, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  protected resolveAlarmVolume(settings?: ToneSettings): number {
    const raw = settings?.alarmVolume;
    const pct = typeof raw === "number" && Number.isFinite(raw) ? Math.max(0, Math.min(100, raw)) : 85;
    return pct / 100;
  }

  playChime(gainScale = 1, isAlarm = false, expectedGen?: number): void {
    if (!this.sfxEnabled || gainScale <= 0) return;
    this.playToneSequence(
      "triangle",
      [523.25, 659.25, 783.99, 1046.5],
      0.42,
      Math.max(0.002, 0.14 * gainScale),
      0.085,
      isAlarm,
      expectedGen
    );
  }

  playTonePreset(
    preset: TonePreset = "chime",
    customDataUrl: string | null = null,
    gainScale = 1,
    volume = 0.85,
    isAlarm = false,
    expectedGen?: number
  ): void {
    if (!this.sfxEnabled) return;
    const safeVol = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0.85));
    if (safeVol <= 0) return;
    const scaledGain = gainScale * safeVol;

    if (!isAlarm) {
      this.stopPreview();
    }
    const gen = expectedGen ?? (isAlarm ? this.alarmGen : this.previewGen);

    if (preset === "custom" && customDataUrl) {
      try {
        const audio = new Audio(customDataUrl);
        audio.volume = Math.max(0, Math.min(1, 0.95 * safeVol));
        if (!isAlarm) {
          this.previewAudio = audio;
          audio.onended = () => {
            if (this.previewAudio === audio) this.previewAudio = null;
          };
        }
        audio.play().catch(() => {
          if (!isAlarm && this.previewAudio === audio) {
            this.previewAudio = null;
          }
          if ((isAlarm && this.alarmRinging && this.alarmGen === gen) || (!isAlarm && this.previewGen === gen)) {
            this.playChime(scaledGain, isAlarm, gen);
          }
        });
        return;
      } catch {
        this.playChime(scaledGain, isAlarm, gen);
        return;
      }
    }
    if (preset === "bell") this.playToneSequence("sine", [880, 1318.5, 1760], 0.65, Math.max(0.002, 0.18 * scaledGain), 0.07, isAlarm, gen);
    else if (preset === "sine") this.playToneSequence("sine", [528, 660], 0.75, Math.max(0.002, 0.2 * scaledGain), 0.12, isAlarm, gen);
    else if (preset === "gong") this.playToneSequence("triangle", [220, 330, 440], 1.2, Math.max(0.002, 0.22 * scaledGain), 0.05, isAlarm, gen);
    else this.playChime(scaledGain, isAlarm, gen);
  }

  playCompletionTone(settings?: ToneSettings): void {
    const vol = this.resolveAlarmVolume(settings);
    this.playTonePreset(settings?.preset ?? "chime", settings?.customDataUrl ?? null, 1.2, vol, false);
  }
}
