package com.tessera.atlas;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.database.ContentObserver;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.PowerManager;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.provider.Settings;
import android.util.Base64;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

final class FocusAlarmAudio {
    private static final String ACTION_VOLUME_CHANGED = "android.media.VOLUME_CHANGED_ACTION";
    private static final String EXTRA_VOLUME_STREAM_TYPE = "android.media.EXTRA_VOLUME_STREAM_TYPE";
    private static final String EXTRA_VOLUME_STREAM_VALUE = "android.media.EXTRA_VOLUME_STREAM_VALUE";
    private static final String PREF_SAVED_ALARM_STREAM_VOL = "savedAlarmStreamVol";
    private static final String CUSTOM_AUDIO_FILENAME = "tessera_custom_tone.audio";
    private static final long OWN_VOLUME_SUPPRESS_MS = 700L;
    private static final long SCREEN_OFF_GUARD_MS = 250L;
    private static final int SAMPLE_RATE = 22050;

    private final Context context;
    private final Handler handler;
    private Runnable alarmTimeoutRunnable;
    private Runnable ringtoneLoopRunnable;
    private Runnable onAlarmEndedCallback;
    private MediaPlayer activeMediaPlayer;
    private Ringtone activeRingtone;
    private Vibrator activeVibrator;
    private AudioFocusRequest activeAudioFocusRequest;
    private AudioManager.OnAudioFocusChangeListener activeFocusListener;

    private Integer savedAlarmStreamVolume = null;
    private BroadcastReceiver hardwareSilenceReceiver;
    private ContentObserver volumeContentObserver;
    private long alarmStartedElapsedMs = 0L;
    private volatile long alarmEndsAtElapsedMs = 0L;
    private long suppressVolumeObserverUntilMs = 0L;
    private int baselineAlarmVol = -1;
    private int baselineMusicVol = -1;
    private int baselineRingVol = -1;
    private int baselineNotifVol = -1;
    private int baselineRingerMode = AudioManager.RINGER_MODE_NORMAL;
    private float lastPlayerGain = 1.0f;
    private boolean pausedForTransientFocus = false;

    FocusAlarmAudio(Context context, Handler handler) {
        this.context = context.getApplicationContext();
        this.handler = handler;
    }

    static int clampVolumePercent(int volumePercent) {
        return Math.max(0, Math.min(100, volumePercent));
    }

    static int computeTargetStreamIndex(int volumePercent, int minVol, int maxVol) {
        int clamped = clampVolumePercent(volumePercent);
        if (clamped == 0) return 0;
        if (maxVol <= 0) return 1;
        int safeMin = Math.max(1, Math.min(minVol, maxVol));
        double desiredSteps = (clamped / 100.0) * maxVol;
        int idx = (int) Math.ceil(desiredSteps);
        return Math.max(safeMin, Math.min(maxVol, idx));
    }

    static float computePlayerGain(int volumePercent, int maxVol, int actualStreamIndex) {
        int clamped = clampVolumePercent(volumePercent);
        if (clamped == 0) return 0f;
        if (maxVol <= 0 || actualStreamIndex <= 0) {
            return Math.max(0.05f, Math.min(1.0f, clamped / 100.0f));
        }
        double desiredSteps = (clamped / 100.0) * maxVol;
        double ratio = desiredSteps / actualStreamIndex;
        return (float) Math.max(0.05, Math.min(1.0, ratio));
    }

    static void restorePendingSystemAlarmVolumeIfAny(Context ctx) {
        if (ctx == null) return;
        SharedPreferences prefs = ctx.getSharedPreferences(TesseraFocusService.TIMER_STATE_PREFS, Context.MODE_PRIVATE);
        if (!prefs.contains(PREF_SAVED_ALARM_STREAM_VOL)) return;
        int savedVol = prefs.getInt(PREF_SAVED_ALARM_STREAM_VOL, -1);
        prefs.edit().remove(PREF_SAVED_ALARM_STREAM_VOL).apply();
        if (savedVol < 0) return;
        try {
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                am.setStreamVolume(AudioManager.STREAM_ALARM, savedVol, 0);
            }
        } catch (Exception ignored) {
        }
    }

    static boolean saveCustomAudioDataUrl(Context ctx, String dataUrl) {
        if (ctx == null) return false;
        File outFile = new File(ctx.getFilesDir(), CUSTOM_AUDIO_FILENAME);
        if (dataUrl == null || dataUrl.trim().isEmpty()) {
            return !outFile.exists() || outFile.delete();
        }
        int commaIdx = dataUrl.indexOf(',');
        String base64Part = commaIdx >= 0 ? dataUrl.substring(commaIdx + 1) : dataUrl;
        try {
            byte[] decoded = Base64.decode(base64Part, Base64.DEFAULT);
            if (decoded == null || decoded.length == 0) return false;
            try (FileOutputStream fos = new FileOutputStream(outFile, false)) {
                fos.write(decoded);
                fos.flush();
            }
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private File getCustomAudioFileIfValid() {
        File f = new File(context.getFilesDir(), CUSTOM_AUDIO_FILENAME);
        return (f.exists() && f.isFile() && f.length() > 0) ? f : null;
    }

    private File ensurePresetWavFile(String preset) {
        String safePreset = preset != null ? preset : "chime";
        double[] freqs;
        double noteDurSec;
        double stepSec;
        double tailSilenceSec;
        if ("bell".equals(safePreset)) {
            freqs = new double[]{880.0, 1318.5, 1760.0};
            noteDurSec = 0.65;
            stepSec = 0.08;
            tailSilenceSec = 0.85;
        } else if ("sine".equals(safePreset)) {
            freqs = new double[]{528.0, 660.0};
            noteDurSec = 0.75;
            stepSec = 0.14;
            tailSilenceSec = 0.75;
        } else if ("gong".equals(safePreset)) {
            freqs = new double[]{220.0, 330.0, 440.0};
            noteDurSec = 1.25;
            stepSec = 0.06;
            tailSilenceSec = 0.90;
        } else {
            safePreset = "chime";
            freqs = new double[]{523.25, 659.25, 783.99, 1046.5};
            noteDurSec = 0.45;
            stepSec = 0.095;
            tailSilenceSec = 0.95;
        }

        File wavFile = new File(context.getCacheDir(), "tessera_tone_" + safePreset + "_v1.wav");
        if (wavFile.exists() && wavFile.length() > 44) {
            return wavFile;
        }

        double totalSec = (freqs.length - 1) * stepSec + noteDurSec + tailSilenceSec;
        int totalSamples = (int) Math.ceil(totalSec * SAMPLE_RATE);
        byte[] pcmBytes = new byte[totalSamples * 2];
        ByteBuffer pcmBuf = ByteBuffer.wrap(pcmBytes).order(ByteOrder.LITTLE_ENDIAN);

        for (int i = 0; i < totalSamples; i++) {
            double t = (double) i / SAMPLE_RATE;
            double sample = 0.0;
            for (int n = 0; n < freqs.length; n++) {
                double start = n * stepSec;
                double localT = t - start;
                if (localT >= 0.0 && localT <= noteDurSec) {
                    double attack = Math.min(1.0, localT / 0.015);
                    double decay = Math.exp(-4.5 * (localT / noteDurSec));
                    double osc = "chime".equals(safePreset) || "gong".equals(safePreset)
                        ? (0.75 * Math.sin(2.0 * Math.PI * freqs[n] * localT)
                            + 0.25 * Math.sin(4.0 * Math.PI * freqs[n] * localT))
                        : Math.sin(2.0 * Math.PI * freqs[n] * localT);
                    sample += osc * attack * decay * 0.42;
                }
            }
            double clamped = Math.max(-0.98, Math.min(0.98, sample));
            pcmBuf.putShort((short) Math.round(clamped * 32767.0));
        }

        try (FileOutputStream fos = new FileOutputStream(wavFile, false)) {
            int dataLen = pcmBytes.length;
            int riffLen = 36 + dataLen;
            ByteBuffer header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN);
            header.put(new byte[]{'R', 'I', 'F', 'F'});
            header.putInt(riffLen);
            header.put(new byte[]{'W', 'A', 'V', 'E'});
            header.put(new byte[]{'f', 'm', 't', ' '});
            header.putInt(16);
            header.putShort((short) 1);
            header.putShort((short) 1);
            header.putInt(SAMPLE_RATE);
            header.putInt(SAMPLE_RATE * 2);
            header.putShort((short) 2);
            header.putShort((short) 16);
            header.put(new byte[]{'d', 'a', 't', 'a'});
            header.putInt(dataLen);
            fos.write(header.array());
            fos.write(pcmBytes);
            fos.flush();
            return wavFile;
        } catch (IOException ignored) {
            return null;
        }
    }

    private Vibrator resolveVibrator() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            VibratorManager vm = (VibratorManager) context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            return vm != null ? vm.getDefaultVibrator() : null;
        }
        return (Vibrator) context.getSystemService(Context.VIBRATOR_SERVICE);
    }

    @SuppressWarnings("deprecation")
    private void startVibrationAlarm(boolean singlePulse) {
        try {
            activeVibrator = resolveVibrator();
            if (activeVibrator == null || !activeVibrator.hasVibrator()) return;
            long[] pattern = singlePulse
                ? new long[]{0L, 350L, 200L, 350L}
                : new long[]{0L, 450L, 450L, 450L, 1200L};
            int repeatIdx = singlePulse ? -1 : 0;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                activeVibrator.vibrate(VibrationEffect.createWaveform(pattern, repeatIdx));
            } else {
                activeVibrator.vibrate(pattern, repeatIdx);
            }
        } catch (Exception ignored) {
        }
    }

    private Uri resolveSystemAlarmUri() {
        Uri uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        if (uri == null) {
            uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        }
        if (uri == null) {
            uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        }
        return uri;
    }

    private AudioAttributes buildAlarmAudioAttributes() {
        return new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
    }

    private boolean isInPhoneCall(AudioManager am) {
        if (am == null) return false;
        int mode = am.getMode();
        return mode == AudioManager.MODE_IN_CALL
            || mode == AudioManager.MODE_IN_COMMUNICATION
            || mode == AudioManager.MODE_RINGTONE;
    }

    @SuppressWarnings("deprecation")
    private void requestAlarmAudioFocus(AudioManager am) {
        if (am == null) return;
        try {
            activeFocusListener = focusChange -> handler.post(() -> {
                if (!TesseraFocusService.alarmRinging) return;
                if (focusChange == AudioManager.AUDIOFOCUS_LOSS) {
                    triggerHardwareSilence();
                } else if (focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
                    if (isInPhoneCall(am)) {
                        triggerHardwareSilence();
                        return;
                    }
                    pausedForTransientFocus = true;
                    try {
                        if (activeMediaPlayer != null && activeMediaPlayer.isPlaying()) {
                            activeMediaPlayer.pause();
                        }
                    } catch (Exception ignored) {
                    }
                    try {
                        if (activeRingtone != null && activeRingtone.isPlaying()) {
                            activeRingtone.stop();
                        }
                    } catch (Exception ignored) {
                    }
                } else if (focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
                    float duck = Math.max(0.05f, lastPlayerGain * 0.2f);
                    applyGainToActivePlayers(duck);
                } else if (focusChange == AudioManager.AUDIOFOCUS_GAIN) {
                    applyGainToActivePlayers(lastPlayerGain);
                    if (pausedForTransientFocus) {
                        pausedForTransientFocus = false;
                        try {
                            if (activeMediaPlayer != null && !activeMediaPlayer.isPlaying()) {
                                activeMediaPlayer.start();
                            }
                        } catch (Exception ignored) {
                        }
                        try {
                            if (activeRingtone != null && !activeRingtone.isPlaying()) {
                                activeRingtone.play();
                            }
                        } catch (Exception ignored) {
                        }
                    }
                }
            });
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                activeAudioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                    .setAudioAttributes(buildAlarmAudioAttributes())
                    .setAcceptsDelayedFocusGain(false)
                    .setOnAudioFocusChangeListener(activeFocusListener)
                    .build();
                am.requestAudioFocus(activeAudioFocusRequest);
            } else {
                am.requestAudioFocus(
                    activeFocusListener,
                    AudioManager.STREAM_ALARM,
                    AudioManager.AUDIOFOCUS_GAIN_TRANSIENT
                );
            }
        } catch (Exception ignored) {
        }
    }

    @SuppressWarnings("deprecation")
    private void abandonAlarmAudioFocus() {
        try {
            AudioManager am = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && activeAudioFocusRequest != null) {
                    am.abandonAudioFocusRequest(activeAudioFocusRequest);
                } else if (activeFocusListener != null) {
                    am.abandonAudioFocus(activeFocusListener);
                }
            }
        } catch (Exception ignored) {
        }
        activeAudioFocusRequest = null;
        activeFocusListener = null;
    }

    private boolean startMediaPlayerWithSource(File fileSource, Uri uriSource, float playerGain, boolean loop) {
        MediaPlayer mp = null;
        try {
            mp = new MediaPlayer();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                mp.setAudioAttributes(buildAlarmAudioAttributes());
            } else {
                @SuppressWarnings("deprecation")
                int streamAlarm = AudioManager.STREAM_ALARM;
                mp.setAudioStreamType(streamAlarm);
            }
            mp.setWakeMode(context, PowerManager.PARTIAL_WAKE_LOCK);
            if (fileSource != null) {
                mp.setDataSource(fileSource.getAbsolutePath());
            } else if (uriSource != null) {
                mp.setDataSource(context, uriSource);
            } else {
                mp.release();
                return false;
            }
            mp.setLooping(loop);
            if (!loop) {
                mp.setOnCompletionListener(player -> {
                    Runnable endedCb = onAlarmEndedCallback;
                    stopAlarmSound();
                    if (endedCb != null) {
                        handler.post(endedCb);
                    }
                });
            }
            mp.prepare();
            mp.setVolume(playerGain, playerGain);
            mp.start();
            activeMediaPlayer = mp;
            return true;
        } catch (Exception ignored) {
            if (mp != null) {
                try {
                    mp.release();
                } catch (Exception ignoredRelease) {
                }
            }
            return false;
        }
    }

    private boolean startConfiguredAudioPlayback(String preset, float playerGain, boolean loop) {
        String safePreset = preset != null ? preset : "chime";
        if ("custom".equals(safePreset)) {
            File customFile = getCustomAudioFileIfValid();
            if (customFile != null && startMediaPlayerWithSource(customFile, null, playerGain, loop)) {
                return true;
            }
            safePreset = "chime";
        }
        if (!"system".equals(safePreset)) {
            File wavFile = ensurePresetWavFile(safePreset);
            if (wavFile != null && startMediaPlayerWithSource(wavFile, null, playerGain, loop)) {
                return true;
            }
        }
        Uri systemUri = resolveSystemAlarmUri();
        if (systemUri != null && startMediaPlayerWithSource(null, systemUri, playerGain, loop)) {
            return true;
        }
        if (systemUri != null) {
            activeRingtone = RingtoneManager.getRingtone(context, systemUri);
            if (activeRingtone != null) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    activeRingtone.setAudioAttributes(buildAlarmAudioAttributes());
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    activeRingtone.setLooping(loop);
                    activeRingtone.setVolume(playerGain);
                }
                activeRingtone.play();
                if (loop) {
                    ringtoneLoopRunnable = new Runnable() {
                        @Override
                        public void run() {
                            if (!TesseraFocusService.alarmRinging || activeRingtone == null) return;
                            try {
                                if (!activeRingtone.isPlaying()) {
                                    activeRingtone.play();
                                }
                            } catch (Exception ignored) {
                            }
                            handler.postDelayed(this, 2200L);
                        }
                    };
                    handler.postDelayed(ringtoneLoopRunnable, 2200L);
                }
                return true;
            }
        }
        return false;
    }

    private void registerHardwareSilenceListeners(AudioManager am) {
        unregisterHardwareSilenceListeners();

        if (am != null) {
            baselineAlarmVol = am.getStreamVolume(AudioManager.STREAM_ALARM);
            baselineMusicVol = am.getStreamVolume(AudioManager.STREAM_MUSIC);
            baselineRingVol = am.getStreamVolume(AudioManager.STREAM_RING);
            baselineNotifVol = am.getStreamVolume(AudioManager.STREAM_NOTIFICATION);
            baselineRingerMode = am.getRingerMode();
        }

        hardwareSilenceReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context ctx, Intent intent) {
                if (!TesseraFocusService.alarmRinging || intent == null || intent.getAction() == null) {
                    return;
                }
                if (isInitialStickyBroadcast()) {
                    return;
                }
                String action = intent.getAction();
                long now = SystemClock.elapsedRealtime();
                long elapsedSinceStart = now - alarmStartedElapsedMs;

                if (Intent.ACTION_SCREEN_OFF.equals(action)) {
                    if (elapsedSinceStart >= SCREEN_OFF_GUARD_MS) {
                        triggerHardwareSilence();
                    }
                } else if (AudioManager.RINGER_MODE_CHANGED_ACTION.equals(action)) {
                    AudioManager audioManager = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
                    if (audioManager != null && audioManager.getRingerMode() != baselineRingerMode) {
                        triggerHardwareSilence();
                    }
                } else if (ACTION_VOLUME_CHANGED.equals(action)) {
                    int streamType = intent.getIntExtra(EXTRA_VOLUME_STREAM_TYPE, -1);
                    int streamVal = intent.getIntExtra(EXTRA_VOLUME_STREAM_VALUE, -1);
                    if (streamType == AudioManager.STREAM_ALARM && now < suppressVolumeObserverUntilMs) {
                        return;
                    }
                    if (streamType == AudioManager.STREAM_ALARM && streamVal >= 0 && streamVal != baselineAlarmVol) {
                        triggerHardwareSilence();
                    } else if (streamType == AudioManager.STREAM_MUSIC && streamVal >= 0 && streamVal != baselineMusicVol) {
                        triggerHardwareSilence();
                    } else if (streamType == AudioManager.STREAM_RING && streamVal >= 0 && streamVal != baselineRingVol) {
                        triggerHardwareSilence();
                    } else if (streamType == AudioManager.STREAM_NOTIFICATION && streamVal >= 0 && streamVal != baselineNotifVol) {
                        triggerHardwareSilence();
                    }
                }
            }
        };

        IntentFilter filter = new IntentFilter();
        filter.addAction(Intent.ACTION_SCREEN_OFF);
        filter.addAction(ACTION_VOLUME_CHANGED);
        filter.addAction(AudioManager.RINGER_MODE_CHANGED_ACTION);

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.registerReceiver(hardwareSilenceReceiver, filter, Context.RECEIVER_EXPORTED);
            } else {
                context.registerReceiver(hardwareSilenceReceiver, filter);
            }
        } catch (Exception ignored) {
            hardwareSilenceReceiver = null;
        }

        volumeContentObserver = new ContentObserver(handler) {
            @Override
            public void onChange(boolean selfChange) {
                super.onChange(selfChange);
                if (!TesseraFocusService.alarmRinging) return;
                if (SystemClock.elapsedRealtime() < suppressVolumeObserverUntilMs) return;
                AudioManager audioManager = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
                if (audioManager == null) return;
                int curAlarm = audioManager.getStreamVolume(AudioManager.STREAM_ALARM);
                int curMusic = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
                int curRing = audioManager.getStreamVolume(AudioManager.STREAM_RING);
                int curNotif = audioManager.getStreamVolume(AudioManager.STREAM_NOTIFICATION);
                if (curAlarm != baselineAlarmVol
                    || curMusic != baselineMusicVol
                    || curRing != baselineRingVol
                    || curNotif != baselineNotifVol) {
                    triggerHardwareSilence();
                }
            }
        };

        try {
            context.getContentResolver().registerContentObserver(
                Settings.System.CONTENT_URI,
                true,
                volumeContentObserver
            );
        } catch (Exception ignored) {
            volumeContentObserver = null;
        }
    }

    private void unregisterHardwareSilenceListeners() {
        if (hardwareSilenceReceiver != null) {
            try {
                context.unregisterReceiver(hardwareSilenceReceiver);
            } catch (Exception ignored) {
            }
            hardwareSilenceReceiver = null;
        }
        if (volumeContentObserver != null) {
            try {
                context.getContentResolver().unregisterContentObserver(volumeContentObserver);
            } catch (Exception ignored) {
            }
            volumeContentObserver = null;
        }
    }

    private void triggerHardwareSilence() {
        Runnable endedCb = onAlarmEndedCallback;
        stopAlarmSound();
        if (endedCb != null) {
            handler.post(endedCb);
        }
    }

    private void persistSavedAlarmVolume(int vol) {
        try {
            context.getSharedPreferences(TesseraFocusService.TIMER_STATE_PREFS, Context.MODE_PRIVATE)
                .edit()
                .putInt(PREF_SAVED_ALARM_STREAM_VOL, vol)
                .apply();
        } catch (Exception ignored) {
        }
    }

    private void clearPersistedSavedAlarmVolume() {
        try {
            context.getSharedPreferences(TesseraFocusService.TIMER_STATE_PREFS, Context.MODE_PRIVATE)
                .edit()
                .remove(PREF_SAVED_ALARM_STREAM_VOL)
                .apply();
        } catch (Exception ignored) {
        }
    }

    private void restoreSystemAlarmVolume() {
        Integer memVol = savedAlarmStreamVolume;
        savedAlarmStreamVolume = null;
        SharedPreferences prefs = context.getSharedPreferences(TesseraFocusService.TIMER_STATE_PREFS, Context.MODE_PRIVATE);
        int volToRestore = memVol != null ? memVol : prefs.getInt(PREF_SAVED_ALARM_STREAM_VOL, -1);
        clearPersistedSavedAlarmVolume();
        if (volToRestore < 0) return;
        try {
            AudioManager am = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                am.setStreamVolume(AudioManager.STREAM_ALARM, volToRestore, 0);
            }
        } catch (Exception ignored) {
        }
    }

    private float applyStreamVolumeForAlarm(AudioManager am, int safeVolume, boolean saveBaselineIfUnset) {
        if (am == null) {
            return safeVolume <= 0 ? 0f : (safeVolume / 100.0f);
        }

        int currentStreamVol = am.getStreamVolume(AudioManager.STREAM_ALARM);
        if (saveBaselineIfUnset && savedAlarmStreamVolume == null) {
            savedAlarmStreamVolume = currentStreamVol;
            persistSavedAlarmVolume(currentStreamVol);
        }

        if (safeVolume <= 0) {
            suppressVolumeObserverUntilMs = SystemClock.elapsedRealtime() + OWN_VOLUME_SUPPRESS_MS;
            try {
                am.setStreamVolume(AudioManager.STREAM_ALARM, 0, 0);
            } catch (RuntimeException ignored) {
            }
            baselineAlarmVol = am.getStreamVolume(AudioManager.STREAM_ALARM);
            return 0f;
        }

        int maxVol = am.getStreamMaxVolume(AudioManager.STREAM_ALARM);
        int minVol = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
            ? am.getStreamMinVolume(AudioManager.STREAM_ALARM)
            : 0;
        int targetIdx = computeTargetStreamIndex(safeVolume, minVol, maxVol);

        suppressVolumeObserverUntilMs = SystemClock.elapsedRealtime() + OWN_VOLUME_SUPPRESS_MS;
        try {
            am.setStreamVolume(AudioManager.STREAM_ALARM, targetIdx, 0);
        } catch (RuntimeException ignored) {
        }
        int actualVol = am.getStreamVolume(AudioManager.STREAM_ALARM);
        baselineAlarmVol = actualVol;
        if (actualVol <= 0) {
            return 0f;
        }
        return computePlayerGain(safeVolume, maxVol, actualVol);
    }

    private void applyGainToActivePlayers(float gain) {
        try {
            if (activeMediaPlayer != null) {
                activeMediaPlayer.setVolume(gain, gain);
            }
            if (activeRingtone != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                activeRingtone.setVolume(gain);
            }
        } catch (Exception ignored) {
        }
    }

    void updateLiveAlarmVolume(int alarmVolumePercent) {
        if (!TesseraFocusService.alarmRinging) return;
        int safeVolume = clampVolumePercent(alarmVolumePercent);
        try {
            AudioManager am = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
            float playerGain = applyStreamVolumeForAlarm(am, safeVolume, true);
            lastPlayerGain = playerGain;
            applyGainToActivePlayers(playerGain);
        } catch (Exception ignored) {
        }
    }

    void startContinuousAlarm(
        int durationSec,
        int alarmVolumePercent,
        String preset,
        boolean isPreview,
        boolean singleShot,
        Runnable onAlarmEnded
    ) {
        stopAlarmSound();
        int safeDurationSec = isPreview
            ? Math.max(2, Math.min(15, durationSec))
            : Math.max(5, Math.min(120, durationSec));
        int safeVolume = clampVolumePercent(alarmVolumePercent);

        if (isPreview && safeVolume == 0) {
            if (onAlarmEnded != null) {
                handler.post(onAlarmEnded);
            }
            return;
        }

        onAlarmEndedCallback = onAlarmEnded;
        alarmStartedElapsedMs = SystemClock.elapsedRealtime();
        alarmEndsAtElapsedMs = alarmStartedElapsedMs + safeDurationSec * 1000L;
        suppressVolumeObserverUntilMs = alarmStartedElapsedMs + OWN_VOLUME_SUPPRESS_MS;
        TesseraFocusService.alarmRinging = true;

        try {
            AudioManager am = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
            int ringerMode = am != null ? am.getRingerMode() : AudioManager.RINGER_MODE_NORMAL;
            boolean inCall = !isPreview && isInPhoneCall(am);

            boolean shouldPlayAudio = safeVolume > 0 && !inCall;
            boolean startedAudio = false;
            float playerGain = 0f;

            if (shouldPlayAudio) {
                playerGain = applyStreamVolumeForAlarm(am, safeVolume, true);
                lastPlayerGain = playerGain;
                if (playerGain > 0f) {
                    if (am != null) {
                        requestAlarmAudioFocus(am);
                    }
                    startedAudio = startConfiguredAudioPlayback(preset, playerGain, !singleShot);
                }
            }

            if (!isPreview && (!startedAudio || safeVolume == 0 || ringerMode != AudioManager.RINGER_MODE_NORMAL || inCall)) {
                startVibrationAlarm(singleShot);
            }

            registerHardwareSilenceListeners(am);
        } catch (Exception ignored) {
        }

        alarmTimeoutRunnable = () -> {
            Runnable endedCb = onAlarmEndedCallback;
            stopAlarmSound();
            if (endedCb != null) {
                endedCb.run();
            }
        };
        handler.postDelayed(alarmTimeoutRunnable, safeDurationSec * 1000L);
    }

    int getRemainingAlarmSec() {
        if (!TesseraFocusService.alarmRinging || alarmEndsAtElapsedMs <= 0L) {
            return 0;
        }
        long remainingMs = alarmEndsAtElapsedMs - SystemClock.elapsedRealtime();
        if (remainingMs <= 0L) {
            return 0;
        }
        return (int) Math.ceil(remainingMs / 1000.0);
    }

    void stopAlarmSound() {
        TesseraFocusService.alarmRinging = false;
        pausedForTransientFocus = false;
        alarmEndsAtElapsedMs = 0L;
        onAlarmEndedCallback = null;
        unregisterHardwareSilenceListeners();

        if (alarmTimeoutRunnable != null) {
            handler.removeCallbacks(alarmTimeoutRunnable);
            alarmTimeoutRunnable = null;
        }
        if (ringtoneLoopRunnable != null) {
            handler.removeCallbacks(ringtoneLoopRunnable);
            ringtoneLoopRunnable = null;
        }
        if (activeMediaPlayer != null) {
            try {
                if (activeMediaPlayer.isPlaying()) {
                    activeMediaPlayer.stop();
                }
            } catch (Exception ignored) {
            }
            try {
                activeMediaPlayer.release();
            } catch (Exception ignored) {
            }
            activeMediaPlayer = null;
        }
        if (activeRingtone != null) {
            try {
                if (activeRingtone.isPlaying()) {
                    activeRingtone.stop();
                }
            } catch (Exception ignored) {
            }
            activeRingtone = null;
        }
        if (activeVibrator != null) {
            try {
                activeVibrator.cancel();
            } catch (Exception ignored) {
            }
            activeVibrator = null;
        }
        abandonAlarmAudioFocus();
        restoreSystemAlarmVolume();
    }
}
