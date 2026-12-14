import type { TonePreset, ToneSettings } from "@tessera/core";

export interface AlarmStateSnapshot {
  ringing: boolean;
  remainingSec: number;
}

class SoundEngine {
  private ctx: AudioContext | null = null;
  private ambientNodes: {
    noise: AudioBufferSourceNode;
    filter: BiquadFilterNode;
    gain: GainNode;
    drone: OscillatorNode;
    droneGain: GainNode;
  } | null = null;
  private unlockBound = false;
  private alarmLoopTimer: number | null = null;
  private alarmCountdownTimer: number | null = null;
  private alarmCustomAudio: HTMLAudioElement | null = null;
  private previewAudio: HTMLAudioElement | null = null;
  private previewOscillators = new Set<OscillatorNode>();
  private alarmOscillators = new Set<OscillatorNode>();
  private previewGen = 0;
  private alarmGen = 0;
  private alarmRinging = false;
  private alarmEndsAtMs = 0;
  private activeAlarmVolume = 0.85;
  private alarmListeners = new Set<(state: AlarmStateSnapshot) => void>();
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

  private ensureCtx(): AudioContext | null {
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

  private playToneSequence(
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

  private notifyAlarmListeners(): void {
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

  private resolveAlarmVolume(settings?: ToneSettings): number {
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

  /**
   * Loops the user's configured completion alarm continuously for `alarmDurationSec` (default 30s)
   * until the timeout elapses or `stopCompletionAlarm()` is called.
   */
  startCompletionAlarm(settings?: ToneSettings): void {
    this.stopCompletionAlarm();
    if (!this.sfxEnabled || typeof window === "undefined") return;
    const vol = this.resolveAlarmVolume(settings);
    this.activeAlarmVolume = vol;
    if (vol <= 0) return;

    const rawDuration = settings?.alarmDurationSec ?? 30;
    const durationSec = Math.min(120, Math.max(5, Math.round(Number.isFinite(rawDuration) ? rawDuration : 30)));
    const preset: TonePreset = settings?.preset ?? "chime";
    const customDataUrl = settings?.customDataUrl ?? null;

    this.alarmGen += 1;
    const myGen = this.alarmGen;
    this.alarmRinging = true;
    this.alarmEndsAtMs = Date.now() + durationSec * 1000;
    this.notifyAlarmListeners();

    const startSynthLoop = () => {
      if (!this.alarmRinging || this.alarmGen !== myGen) return;
      const pulse = () => {
        if (!this.alarmRinging || this.alarmGen !== myGen) return;
        if (Date.now() >= this.alarmEndsAtMs) {
          this.stopCompletionAlarm();
          return;
        }
        this.playTonePreset(
          preset === "custom" ? "chime" : preset,
          null,
          1.45,
          this.activeAlarmVolume,
          true,
          myGen
        );
      };
      pulse();
      const cadenceMs = preset === "gong" ? 2400 : 1850;
      this.alarmLoopTimer = window.setInterval(pulse, cadenceMs);
    };

    if (preset === "custom" && customDataUrl) {
      try {
        const audio = new Audio(customDataUrl);
        audio.loop = true;
        audio.volume = Math.max(0, Math.min(1, vol));
        this.alarmCustomAudio = audio;
        void audio.play().catch(() => {
          if (this.alarmCustomAudio === audio) {
            this.alarmCustomAudio = null;
          }
          startSynthLoop();
        });
      } catch {
        startSynthLoop();
      }
    } else {
      startSynthLoop();
    }

    this.alarmCountdownTimer = window.setInterval(() => {
      if (!this.alarmRinging || this.alarmGen !== myGen) return;
      if (Date.now() >= this.alarmEndsAtMs) {
        this.stopCompletionAlarm();
        return;
      }
      this.notifyAlarmListeners();
    }, 500);
  }

  updateActiveAlarmVolume(volumePercent: number): void {
    const pct = Number.isFinite(volumePercent) ? Math.max(0, Math.min(100, volumePercent)) : 85;
    this.activeAlarmVolume = pct / 100;
    if (this.alarmOscillators.size > 0) {
      for (const osc of this.alarmOscillators) {
        try {
          osc.stop();
          osc.disconnect();
        } catch {
          // Ignore oscillator stop errors
        }
      }
      this.alarmOscillators.clear();
    }
    if (this.alarmCustomAudio) {
      this.alarmCustomAudio.volume = Math.max(0, Math.min(1, this.activeAlarmVolume));
    }
    if (this.previewAudio) {
      this.previewAudio.volume = Math.max(0, Math.min(1, 0.95 * this.activeAlarmVolume));
    }
  }

  stopCompletionAlarm(): void {
    const wasRinging = this.alarmRinging;
    this.alarmGen += 1;
    this.alarmRinging = false;
    this.alarmEndsAtMs = 0;
    this.stopPreview();

    if (this.alarmLoopTimer !== null) {
      window.clearInterval(this.alarmLoopTimer);
      this.alarmLoopTimer = null;
    }
    if (this.alarmCountdownTimer !== null) {
      window.clearInterval(this.alarmCountdownTimer);
      this.alarmCountdownTimer = null;
    }
    if (this.alarmOscillators.size > 0) {
      for (const osc of this.alarmOscillators) {
        try {
          osc.stop();
          osc.disconnect();
        } catch {
          // Ignore oscillator stop errors
        }
      }
      this.alarmOscillators.clear();
    }
    if (this.alarmCustomAudio) {
      try {
        this.alarmCustomAudio.pause();
        this.alarmCustomAudio.currentTime = 0;
        this.alarmCustomAudio.src = "";
      } catch {
        // Ignore audio stop errors
      }
      this.alarmCustomAudio = null;
    }
    if (wasRinging) {
      this.notifyAlarmListeners();
    }
  }

  toggleAmbient(): boolean {
    const nextEnabled = !this.ambientEnabled;
    if (nextEnabled) {
      const ctx = this.ensureCtx();
      if (!ctx) return false;
      this.ambientEnabled = true;
      const startNodes = () => {
        if (!this.ambientEnabled || this.ambientNodes) return;
        const bufferSize = ctx.sampleRate * 2;
        const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        let lastOut = 0;
        for (let i = 0; i < bufferSize; i++) {
          const white = Math.random() * 2 - 1;
          data[i] = ((lastOut + 0.02 * white) / 1.02) * 2.1;
          lastOut = data[i] ?? 0;
        }
        const noise = ctx.createBufferSource();
        noise.buffer = buffer;
        noise.loop = true;

        const filter = ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.value = 320;

        const gain = ctx.createGain();
        gain.gain.value = 0.08;

        const drone = ctx.createOscillator();
        drone.type = "sine";
        drone.frequency.value = 110;
        const droneGain = ctx.createGain();
        droneGain.gain.value = 0.015;

        noise.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        drone.connect(droneGain);
        droneGain.connect(ctx.destination);
        noise.start();
        drone.start();
        this.ambientNodes = { noise, filter, gain, drone, droneGain };
      };
      if (ctx.state === "suspended") {
        void ctx.resume().then(startNodes).catch(() => {});
      } else {
        startNodes();
      }
    } else {
      this.ambientEnabled = false;
      if (this.ambientNodes) {
        const { noise, filter, gain, drone, droneGain } = this.ambientNodes;
        try {
          noise.stop();
          drone.stop();
        } catch {
          // Ignore stop errors
        }
        noise.disconnect();
        filter.disconnect();
        gain.disconnect();
        drone.disconnect();
        droneGain.disconnect();
        noise.buffer = null;
        this.ambientNodes = null;
      }
    }
    return this.ambientEnabled;
  }
}

export const AudioEngine = new SoundEngine();
