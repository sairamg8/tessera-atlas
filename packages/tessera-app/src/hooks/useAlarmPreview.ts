import { useCallback, useEffect, useRef, useState } from "react";
import type { ToneSettings } from "@tessera/core";
import { AudioEngine } from "../services/audio";
import {
  isAndroidNative,
  onAndroidAlarmDismissed,
  previewAndroidFocusAlarm,
  stopAndroidPreviewAlarm,
  syncAndroidCustomAlarmAudio,
  updateAndroidAlarmVolume
} from "../services/storage";

export function clampAlarmVolume(raw: number | undefined): number {
  return typeof raw === "number" && Number.isFinite(raw)
    ? Math.max(0, Math.min(100, Math.round(raw)))
    : 85;
}

/**
 * Shared controller for Alarm & Tone preview/testing across Settings and ToneSettingsModal.
 * Guarantees single-active playback (never overlapping previews or alarms), safe unmount cleanup,
 * live volume updates, and unified Android USAGE_ALARM routing.
 */
export function useAlarmPreview(
  active: boolean,
  toneSettings: ToneSettings,
  onShowToast?: (message: string) => void
) {
  const android = isAndroidNative();
  const [isTestingAlarm, setIsTestingAlarm] = useState(false);
  const testingRef = useRef(false);
  const reqIdRef = useRef(0);
  const uploadSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const activeRef = useRef(active);
  activeRef.current = active;
  const toneSettingsRef = useRef(toneSettings);
  toneSettingsRef.current = toneSettings;

  const stopPreviewAndTest = useCallback(() => {
    reqIdRef.current += 1;
    uploadSeqRef.current += 1;
    testingRef.current = false;
    if (mountedRef.current) setIsTestingAlarm(false);
    if (android) {
      stopAndroidPreviewAlarm();
    } else {
      AudioEngine.stopCompletionAlarm();
    }
  }, [android]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!active) {
      if (testingRef.current) {
        stopPreviewAndTest();
      } else if (!android) {
        AudioEngine.stopPreview();
      }
      return;
    }

    if (android) {
      const unsub = onAndroidAlarmDismissed(() => {
        testingRef.current = false;
        if (mountedRef.current) setIsTestingAlarm(false);
      });
      return () => {
        unsub();
        if (testingRef.current) {
          stopPreviewAndTest();
        }
      };
    }

    const unsub = AudioEngine.subscribeAlarmState((snap) => {
      if (!snap.ringing) {
        testingRef.current = false;
        if (mountedRef.current) setIsTestingAlarm(false);
      }
    });
    return () => {
      unsub();
      if (testingRef.current) {
        stopPreviewAndTest();
      } else {
        AudioEngine.stopPreview();
      }
    };
  }, [active, android, stopPreviewAndTest]);

  const startTestAlarm = useCallback(async (nextSettings: ToneSettings) => {
    if (!activeRef.current) return;
    const vol = clampAlarmVolume(nextSettings.alarmVolume);
    if (vol <= 0) {
      onShowToast?.("Alarm volume is muted (0%). Raise the slider to test.");
      return;
    }
    const myReqId = ++reqIdRef.current;
    if (android) {
      if (nextSettings.preset === "custom" && nextSettings.customDataUrl) {
        await syncAndroidCustomAlarmAudio(nextSettings.customDataUrl);
        if (!mountedRef.current || !activeRef.current || reqIdRef.current !== myReqId) return;
      }
      testingRef.current = true;
      setIsTestingAlarm(true);
      const playing = await previewAndroidFocusAlarm(vol, nextSettings.preset ?? "chime", false);
      if (!mountedRef.current || !activeRef.current || reqIdRef.current !== myReqId) {
        if (playing) stopAndroidPreviewAlarm();
        return;
      }
      testingRef.current = playing;
      setIsTestingAlarm(playing);
      if (!playing) {
        onShowToast?.("A focus alarm is already ringing.");
      }
    } else {
      testingRef.current = true;
      setIsTestingAlarm(true);
      AudioEngine.startCompletionAlarm({ ...nextSettings, alarmVolume: vol, alarmDurationSec: 10 });
    }
  }, [android, onShowToast]);

  const toggleTestAlarm = useCallback(() => {
    if (testingRef.current) {
      stopPreviewAndTest();
    } else {
      void startTestAlarm(toneSettings);
    }
  }, [startTestAlarm, stopPreviewAndTest, toneSettings]);

  const previewToneChange = useCallback(async (nextSettings: ToneSettings) => {
    if (!activeRef.current) return;
    const vol = clampAlarmVolume(nextSettings.alarmVolume);
    if (vol <= 0) return;

    if (testingRef.current) {
      stopPreviewAndTest();
      await startTestAlarm(nextSettings);
      return;
    }

    const myReqId = ++reqIdRef.current;
    if (android) {
      if (nextSettings.preset === "custom" && nextSettings.customDataUrl) {
        await syncAndroidCustomAlarmAudio(nextSettings.customDataUrl);
        if (!mountedRef.current || !activeRef.current || reqIdRef.current !== myReqId) return;
      }
      const playing = await previewAndroidFocusAlarm(vol, nextSettings.preset ?? "chime", true);
      if (playing && (!mountedRef.current || !activeRef.current || reqIdRef.current !== myReqId)) {
        stopAndroidPreviewAlarm();
      }
    } else {
      AudioEngine.playCompletionTone({ ...nextSettings, alarmVolume: vol });
    }
  }, [android, startTestAlarm, stopPreviewAndTest]);

  const updateLiveVolume = useCallback((nextVol: number) => {
    const clamped = clampAlarmVolume(nextVol);
    if (clamped === 0) {
      if (testingRef.current) {
        stopPreviewAndTest();
      } else if (android) {
        stopAndroidPreviewAlarm();
      } else {
        AudioEngine.stopPreview();
      }
      return;
    }
    if (android) {
      if (testingRef.current) {
        updateAndroidAlarmVolume(clamped);
      }
    } else {
      AudioEngine.updateActiveAlarmVolume(clamped);
    }
  }, [android, stopPreviewAndTest]);

  const handleUploadCustomFile = useCallback((
    file: File | undefined,
    onUpdate: (next: ToneSettings) => void
  ) => {
    if (!file) return;
    if (file.size > 1_500_000) {
      onShowToast?.("Audio file must be 1.5 MB or smaller.");
      return;
    }
    const uploadSeq = ++uploadSeqRef.current;
    const reader = new FileReader();
    reader.onload = () => {
      if (!mountedRef.current || !activeRef.current || uploadSeqRef.current !== uploadSeq) return;
      const dataUrl = String(reader.result || "");
      const next: ToneSettings = {
        ...toneSettingsRef.current,
        preset: "custom",
        customName: file.name,
        customDataUrl: dataUrl
      };
      onUpdate(next);
      void previewToneChange(next);
    };
    reader.onerror = () => {
      if (!mountedRef.current || !activeRef.current || uploadSeqRef.current !== uploadSeq) return;
      onShowToast?.("Could not read selected audio file.");
    };
    reader.readAsDataURL(file);
  }, [onShowToast, previewToneChange]);

  const clearCustomAudio = useCallback((onUpdate: (next: ToneSettings) => void) => {
    stopPreviewAndTest();
    if (android) {
      void syncAndroidCustomAlarmAudio(null);
    }
    onUpdate({
      ...toneSettings,
      preset: toneSettings.preset === "custom" ? "chime" : toneSettings.preset,
      customName: "",
      customDataUrl: null
    });
    onShowToast?.("Cleared custom audio file");
  }, [android, onShowToast, stopPreviewAndTest, toneSettings]);

  return {
    android,
    isTestingAlarm,
    toggleTestAlarm,
    previewToneChange,
    updateLiveVolume,
    handleUploadCustomFile,
    clearCustomAudio,
    stopPreviewAndTest
  };
}
