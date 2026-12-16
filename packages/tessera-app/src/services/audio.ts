import type { TonePreset, ToneSettings } from "@tessera/core";
import { SoundEngineBase } from "./audioBase";

export type { AlarmStateSnapshot } from "./audioBase";

class SoundEngine extends SoundEngineBase {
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
