package com.tessera.atlas;

import android.app.Notification;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.content.res.Configuration;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;

public class TesseraFocusService extends Service {
    public static final int ALARM_PENDING_INTENT_RC = 4103;
    public static final int BREAK_ALARM_PENDING_INTENT_RC = 4105;
    public static final int OVERTIME_NUDGE_PENDING_INTENT_RC = 4106;

    public static final String ACTION_UPDATE = "com.tessera.atlas.ACTION_FOCUS_UPDATE";
    public static final String ACTION_STOP = "com.tessera.atlas.ACTION_FOCUS_STOP";
    public static final String ACTION_DISMISS_ALARM = "com.tessera.atlas.ACTION_DISMISS_ALARM";
    public static final String ACTION_ALARM_DISMISSED = "com.tessera.atlas.ACTION_ALARM_DISMISSED";
    public static final String ACTION_PREVIEW_ALARM = "com.tessera.atlas.ACTION_PREVIEW_ALARM";
    public static final String ACTION_STOP_PREVIEW_ALARM = "com.tessera.atlas.ACTION_STOP_PREVIEW_ALARM";
    public static final String ACTION_UPDATE_ALARM_VOLUME = "com.tessera.atlas.ACTION_UPDATE_ALARM_VOLUME";
    public static final String ACTION_ALARM_FIRED = "com.tessera.atlas.ACTION_ALARM_FIRED";
    public static final String ACTION_BREAK_FIRED = "com.tessera.atlas.ACTION_BREAK_FIRED";
    public static final String ACTION_OVERTIME_NUDGE_FIRED = "com.tessera.atlas.ACTION_OVERTIME_NUDGE_FIRED";
    public static final String ACTION_SCHEDULE_BREAK = "com.tessera.atlas.ACTION_SCHEDULE_BREAK";
    public static final String ACTION_CANCEL_BREAK = "com.tessera.atlas.ACTION_CANCEL_BREAK";
    public static final String ACTION_FOCUS_COMPLETED = "com.tessera.atlas.ACTION_FOCUS_COMPLETED";
    public static final String ACTION_SHOW_BUBBLE = "com.tessera.atlas.ACTION_SHOW_BUBBLE";
    public static final String ACTION_HIDE_BUBBLE = "com.tessera.atlas.ACTION_HIDE_BUBBLE";

    public static final String EXTRA_RUNNING = "running";
    public static final String EXTRA_TITLE = "taskTitle";
    public static final String EXTRA_ENDS_AT = "endsAtEpochMs";
    public static final String EXTRA_REMAINING_SEC = "remainingSec";
    public static final String EXTRA_ALARM_DURATION_SEC = "alarmDurationSec";
    public static final String EXTRA_ALARM_VOLUME = "alarmVolume";
    public static final String EXTRA_ALARM_PRESET = "alarmPreset";
    public static final String EXTRA_OVERTIME_NUDGE = "overtimeNudge15m";
    public static final String EXTRA_IS_OVERTIME = "isOvertime";
    public static final String EXTRA_FROM_NOTIFICATION = "fromNotification";
    public static final String EXTRA_STARTED_AS_FOREGROUND = "startedAsForeground";
    public static final String EXTRA_SINGLE_SHOT = "singleShot";

    public static final int DEFAULT_ALARM_VOLUME = 85;

    private static final int FOCUS_NOTIFICATION_ID = 4101;
    public static final String TIMER_STATE_PREFS = "tessera_focus_service_state";
    public static final String BUBBLE_PREFS = "tessera_bubble_prefs";
    public static final String PREF_FLOATING_BUBBLE_ENABLED = "floating_bubble_enabled";

    public static boolean isFloatingBubbleEnabled(Context context) {
        if (context == null) return true;
        return context.getSharedPreferences(BUBBLE_PREFS, MODE_PRIVATE)
            .getBoolean(PREF_FLOATING_BUBBLE_ENABLED, true);
    }

    public static void setFloatingBubbleEnabled(Context context, boolean enabled) {
        if (context == null) return;
        context.getSharedPreferences(BUBBLE_PREFS, MODE_PRIVATE)
            .edit()
            .putBoolean(PREF_FLOATING_BUBBLE_ENABLED, enabled)
            .apply();
    }

    private enum AlarmKind {
        NONE,
        PREVIEW,
        COMPLETION
    }

    private static volatile boolean timerActive = false;
    static volatile boolean alarmRinging = false;
    private static volatile AlarmKind activeAlarmKind = AlarmKind.NONE;
    private static volatile long completionAlarmEndsAtElapsedMs = 0L;

    public static boolean isTimerActive() {
        return timerActive;
    }

    public static boolean isAlarmRinging() {
        return alarmRinging;
    }

    public static boolean isCompletionAlarmRinging() {
        return alarmRinging
            && activeAlarmKind == AlarmKind.COMPLETION
            && completionAlarmEndsAtElapsedMs > SystemClock.elapsedRealtime();
    }

    public static int getCompletionAlarmRemainingSec() {
        if (!isCompletionAlarmRinging()) {
            return 0;
        }
        long remMs = completionAlarmEndsAtElapsedMs - SystemClock.elapsedRealtime();
        if (remMs <= 0L) {
            return 0;
        }
        return (int) Math.ceil(remMs / 1000.0);
    }

    private final Handler handler = new Handler(Looper.getMainLooper());

    boolean currentRunning = false;
    boolean currentOvertime = false;
    private String currentTitle = "Deep Focus";
    long currentEndsAtMs = 0L;
    int currentRemainingSec = 0;
    private int currentAlarmDurationSec = 30;
    private int currentAlarmVolume = DEFAULT_ALARM_VOLUME;
    private String currentAlarmPreset = "chime";
    private boolean currentOvertimeNudge15m = false;

    @Override
    public void onCreate() {
        super.onCreate();
        FocusAlarmAudio.restorePendingSystemAlarmVolumeIfAny(this);
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void startForegroundCompat(Notification notification) {
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(FOCUS_NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            startForeground(FOCUS_NOTIFICATION_ID, notification);
        }
    }

    private void stopForegroundCompat() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            stopForeground(true);
        }
    }

    private void finishStubForegroundAndStop(int startId, boolean startedAsForeground) {
        if (startedAsForeground) {
            Notification stub = buildOngoingNotification(false, currentTitle, currentEndsAtMs, 0, false);
            startForegroundCompat(stub);
            stopForegroundCompat();
        }
        stopSelf(startId);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;

        if (intent == null) {
            restoreTimerState(null, 30, DEFAULT_ALARM_VOLUME, "chime", false);
            if (!timerActive) {
                stopSelf(startId);
                return START_NOT_STICKY;
            }
            Notification restored = buildOngoingNotification(currentRunning, currentTitle, currentEndsAtMs, currentRemainingSec, currentOvertime);
            startForegroundCompat(restored);
            scheduleActiveAlarmsIfNeeded();
            updateBubbleText();
            return START_STICKY;
        }

        if (ACTION_PREVIEW_ALARM.equals(action)) {
            int previewVol = FocusAlarmAudio.clampVolumePercent(
                intent.getIntExtra(EXTRA_ALARM_VOLUME, currentAlarmVolume)
            );
            String previewPreset = intent.getStringExtra(EXTRA_ALARM_PRESET);
            if (previewPreset == null || previewPreset.trim().isEmpty()) {
                previewPreset = currentAlarmPreset;
            }
            boolean singleShot = intent.getBooleanExtra(EXTRA_SINGLE_SHOT, false);
            activeAlarmKind = AlarmKind.PREVIEW;
            int previewDurationSec = singleShot ? 4 : 10;
            audio().startContinuousAlarm(previewDurationSec, previewVol, previewPreset, true, singleShot, () -> {
                activeAlarmKind = AlarmKind.NONE;
                sendAlarmDismissedBroadcast();
                if (!timerActive) {
                    stopSelf(startId);
                }
            });
            return timerActive ? START_STICKY : START_NOT_STICKY;
        }

        if (ACTION_STOP_PREVIEW_ALARM.equals(action)) {
            if (activeAlarmKind == AlarmKind.PREVIEW || !isCompletionAlarmRinging()) {
                stopAlarmSound();
                sendAlarmDismissedBroadcast();
            }
            if (!timerActive) {
                stopSelf(startId);
                return START_NOT_STICKY;
            }
            return START_STICKY;
        }

        if (ACTION_UPDATE_ALARM_VOLUME.equals(action)) {
            int nextVol = FocusAlarmAudio.clampVolumePercent(
                intent.getIntExtra(EXTRA_ALARM_VOLUME, currentAlarmVolume)
            );
            currentAlarmVolume = nextVol;
            if (timerActive) {
                persistTimerState();
            }
            if (alarmRinging && alarmAudio != null) {
                alarmAudio.updateLiveAlarmVolume(nextVol);
            }
            if (!timerActive && !alarmRinging) {
                stopSelf(startId);
                return START_NOT_STICKY;
            }
            return START_STICKY;
        }

        if (ACTION_SCHEDULE_BREAK.equals(action)) {
            long endsAt = intent.getLongExtra(EXTRA_ENDS_AT, 0L);
            String breakLabel = intent.getStringExtra(EXTRA_TITLE);
            int breakVol = FocusAlarmAudio.clampVolumePercent(
                intent.getIntExtra(EXTRA_ALARM_VOLUME, currentAlarmVolume)
            );
            String breakPreset = intent.getStringExtra(EXTRA_ALARM_PRESET);
            if (endsAt > System.currentTimeMillis()) {
                alarmScheduler().scheduleBreakAlarm(
                    endsAt,
                    (breakLabel == null || breakLabel.trim().isEmpty()) ? "Recharge Break" : breakLabel,
                    breakVol,
                    breakPreset
                );
            }
            if (!timerActive && !alarmRinging) {
                stopSelf(startId);
                return START_NOT_STICKY;
            }
            return START_STICKY;
        }

        if (ACTION_CANCEL_BREAK.equals(action)) {
            alarmScheduler().cancelBreakAlarm();
            if (!timerActive) {
                stopSelf(startId);
                return START_NOT_STICKY;
            }
            return START_STICKY;
        }

        if (ACTION_BREAK_FIRED.equals(action)) {
            boolean startedFg = intent.getBooleanExtra(EXTRA_STARTED_AS_FOREGROUND, false);
            String breakLabel = intent.getStringExtra(EXTRA_TITLE);
            int breakVol = FocusAlarmAudio.clampVolumePercent(
                intent.getIntExtra(EXTRA_ALARM_VOLUME, currentAlarmVolume)
            );
            String breakPreset = intent.getStringExtra(EXTRA_ALARM_PRESET);
            if (startedFg && !timerActive) {
                Notification stub = buildOngoingNotification(false, "Recharge Break", System.currentTimeMillis(), 0, false);
                startForegroundCompat(stub);
                stopForegroundCompat();
            }
            notifications().showSimpleAlertNotification(
                "Break Complete",
                ((breakLabel == null || breakLabel.trim().isEmpty()) ? "Recharge Break" : breakLabel)
                    + " finished — ready for your next focus block"
            );
            activeAlarmKind = AlarmKind.COMPLETION;
            completionAlarmEndsAtElapsedMs = SystemClock.elapsedRealtime() + 8 * 1000L;
            audio().startContinuousAlarm(8, breakVol, breakPreset, false, true, () -> {
                activeAlarmKind = AlarmKind.NONE;
                completionAlarmEndsAtElapsedMs = 0L;
                if (!timerActive) {
                    stopSelf(startId);
                }
            });
            return timerActive ? START_STICKY : START_NOT_STICKY;
        }

        if (ACTION_OVERTIME_NUDGE_FIRED.equals(action)) {
            boolean startedFg = intent.getBooleanExtra(EXTRA_STARTED_AS_FOREGROUND, false);
            restoreTimerState(null, 30, DEFAULT_ALARM_VOLUME, "chime", false);
            if (!timerActive || !currentRunning || !currentOvertime || !currentOvertimeNudge15m) {
                finishStubForegroundAndStop(startId, startedFg);
                return START_NOT_STICKY;
            }
            Notification ongoing = buildOngoingNotification(true, currentTitle, currentEndsAtMs, currentRemainingSec, true);
            startForegroundCompat(ongoing);
            long elapsedOtMs = Math.max(0L, System.currentTimeMillis() - currentEndsAtMs);
            long bucket = Math.max(1L, elapsedOtMs / 900_000L);
            notifications().showSimpleAlertNotification(
                "Tessera Atlas — Overtime",
                currentTitle + " · +" + (bucket * 15L) + "m extra focused"
            );
            audio().startContinuousAlarm(6, currentAlarmVolume, currentAlarmPreset, false, true, () -> {
                activeAlarmKind = AlarmKind.NONE;
            });
            long nextNudgeAt = currentEndsAtMs + (bucket + 1L) * 900_000L;
            alarmScheduler().scheduleOvertimeNudge(nextNudgeAt, currentTitle, currentAlarmVolume, currentAlarmPreset);
            return START_STICKY;
        }

        if (ACTION_STOP.equals(action)) {
            boolean wasRinging = alarmRinging;
            timerActive = false;
            clearPersistedTimerState();
            cancelCompletionAlarm();
            alarmScheduler().cancelOvertimeNudge();
            stopAlarmSound();
            cancelCompletionNotification();
            if (wasRinging) {
                sendAlarmDismissedBroadcast();
            }
            hideBubble();
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }

        if (ACTION_DISMISS_ALARM.equals(action)) {
            boolean startedFg = intent.getBooleanExtra(EXTRA_STARTED_AS_FOREGROUND, false);
            cancelCompletionAlarm();
            stopAlarmSound();
            cancelCompletionNotification();
            sendAlarmDismissedBroadcast();
            if (!timerActive) {
                finishStubForegroundAndStop(startId, startedFg);
                return START_NOT_STICKY;
            }
            if (currentRunning && !currentOvertime) {
                currentRunning = false;
                currentRemainingSec = 0;
                persistTimerState();
                updateBubbleText();
            }
            Notification ongoing = buildOngoingNotification(currentRunning, currentTitle, currentEndsAtMs, currentRemainingSec, currentOvertime);
            startForegroundCompat(ongoing);
            return START_STICKY;
        }

        if (ACTION_ALARM_FIRED.equals(action)) {
            boolean startedFg = intent.getBooleanExtra(EXTRA_STARTED_AS_FOREGROUND, false);
            String titleExtra = intent.getStringExtra(EXTRA_TITLE);
            int alarmSec = intent.getIntExtra(EXTRA_ALARM_DURATION_SEC, currentAlarmDurationSec);
            if (alarmSec < 10) alarmSec = 30;
            int alarmVol = intent.getIntExtra(EXTRA_ALARM_VOLUME, currentAlarmVolume);
            String presetExtra = intent.getStringExtra(EXTRA_ALARM_PRESET);
            restoreTimerState(titleExtra, alarmSec, alarmVol, presetExtra, currentOvertimeNudge15m);

            if (!timerActive) {
                finishStubForegroundAndStop(startId, startedFg);
                return START_NOT_STICKY;
            }

            if (!currentRunning && !currentOvertime && currentRemainingSec == 0) {
                Notification waiting = buildOngoingNotification(false, currentTitle, currentEndsAtMs, 0, false);
                startForegroundCompat(waiting);
                return START_STICKY;
            }

            if (!currentRunning || currentOvertime) {
                finishStubForegroundAndStop(startId, startedFg);
                return START_NOT_STICKY;
            }

            if (currentEndsAtMs > System.currentTimeMillis() + 1000L) {
                Notification ongoing = buildOngoingNotification(true, currentTitle, currentEndsAtMs, currentRemainingSec, false);
                startForegroundCompat(ongoing);
                scheduleCompletionAlarm(currentEndsAtMs, currentTitle, currentAlarmDurationSec, currentAlarmVolume, currentAlarmPreset);
                return START_STICKY;
            }
            onTimerCompleted(currentTitle, currentAlarmDurationSec, currentAlarmVolume, currentAlarmPreset);
            return START_STICKY;
        }

        if (ACTION_SHOW_BUBBLE.equals(action)) {
            boolean startedFg = intent.getBooleanExtra(EXTRA_STARTED_AS_FOREGROUND, false);
            if (!isFloatingBubbleEnabled(this)) {
                hideBubble();
                if (timerActive || alarmRinging) {
                    if (startedFg) {
                        Notification ongoing = buildOngoingNotification(currentRunning, currentTitle, currentEndsAtMs, currentRemainingSec, currentOvertime);
                        startForegroundCompat(ongoing);
                    }
                    return START_STICKY;
                }
                finishStubForegroundAndStop(startId, startedFg);
                return START_NOT_STICKY;
            }
            if (!timerActive) {
                restoreTimerState(null, 30, DEFAULT_ALARM_VOLUME, "chime", false);
            }
            if (timerActive) {
                if (startedFg) {
                    Notification ongoing = buildOngoingNotification(currentRunning, currentTitle, currentEndsAtMs, currentRemainingSec, currentOvertime);
                    startForegroundCompat(ongoing);
                }
                showBubble();
                return START_STICKY;
            }
            finishStubForegroundAndStop(startId, startedFg);
            return START_NOT_STICKY;
        }

        if (ACTION_HIDE_BUBBLE.equals(action)) {
            hideBubble();
            if (!timerActive && !alarmRinging) {
                stopSelf(startId);
                return START_NOT_STICKY;
            }
            return START_STICKY;
        }

        timerActive = true;
        currentRunning = intent.getBooleanExtra(EXTRA_RUNNING, false);
        String titleExtra = intent.getStringExtra(EXTRA_TITLE);
        currentTitle = (titleExtra == null || titleExtra.trim().isEmpty()) ? "Deep Focus" : titleExtra;
        currentEndsAtMs = intent.getLongExtra(EXTRA_ENDS_AT, System.currentTimeMillis());
        currentRemainingSec = intent.getIntExtra(EXTRA_REMAINING_SEC, 0);
        currentAlarmDurationSec = intent.getIntExtra(EXTRA_ALARM_DURATION_SEC, 30);
        if (currentAlarmDurationSec < 10) currentAlarmDurationSec = 30;
        currentAlarmVolume = FocusAlarmAudio.clampVolumePercent(
            intent.getIntExtra(EXTRA_ALARM_VOLUME, DEFAULT_ALARM_VOLUME)
        );
        String presetExtra = intent.getStringExtra(EXTRA_ALARM_PRESET);
        currentAlarmPreset = (presetExtra == null || presetExtra.trim().isEmpty()) ? "chime" : presetExtra;
        currentOvertimeNudge15m = intent.getBooleanExtra(EXTRA_OVERTIME_NUDGE, false);
        currentOvertime = intent.getBooleanExtra(EXTRA_IS_OVERTIME, false);
        persistTimerState();

        if (currentRunning && activeAlarmKind == AlarmKind.COMPLETION) {
            stopAlarmSound();
            cancelCompletionNotification();
            sendAlarmDismissedBroadcast();
        }

        Notification notification = buildOngoingNotification(currentRunning, currentTitle, currentEndsAtMs, currentRemainingSec, currentOvertime);
        startForegroundCompat(notification);

        cancelCompletionAlarm();
        alarmScheduler().cancelOvertimeNudge();
        scheduleActiveAlarmsIfNeeded();

        updateBubbleText();
        return START_STICKY;
    }

    private void scheduleActiveAlarmsIfNeeded() {
        long now = System.currentTimeMillis();
        if (!currentRunning) return;
        if (!currentOvertime && currentEndsAtMs > now) {
            scheduleCompletionAlarm(currentEndsAtMs, currentTitle, currentAlarmDurationSec, currentAlarmVolume, currentAlarmPreset);
        } else if (currentOvertime && currentOvertimeNudge15m) {
            long elapsedOtMs = Math.max(0L, now - currentEndsAtMs);
            long nextBucket = (elapsedOtMs / 900_000L) + 1L;
            long nextNudgeAt = currentEndsAtMs + nextBucket * 900_000L;
            alarmScheduler().scheduleOvertimeNudge(nextNudgeAt, currentTitle, currentAlarmVolume, currentAlarmPreset);
        }
    }

    void onTimerCompleted(String titleCopy, int alarmSecCopy, int alarmVolCopy, String presetCopy) {
        if (!timerActive || !currentRunning || currentOvertime) {
            return;
        }
        cancelCompletionAlarm();
        currentRunning = false;
        currentRemainingSec = 0;
        persistTimerState();

        Notification ongoing = buildOngoingNotification(false, titleCopy, currentEndsAtMs, 0, false);
        startForegroundCompat(ongoing);

        startContinuousAlarm(alarmSecCopy, alarmVolCopy, presetCopy);
        showCompletionNotification(titleCopy);
        updateBubbleText();

        Intent completedBroadcast = new Intent(ACTION_FOCUS_COMPLETED);
        completedBroadcast.setPackage(getPackageName());
        completedBroadcast.putExtra(EXTRA_TITLE, titleCopy);
        sendBroadcast(completedBroadcast);
    }

    private void sendAlarmDismissedBroadcast() {
        Intent dismissedBroadcast = new Intent(ACTION_ALARM_DISMISSED);
        dismissedBroadcast.setPackage(getPackageName());
        sendBroadcast(dismissedBroadcast);
    }

    private void onAlarmEndedOrSilenced() {
        activeAlarmKind = AlarmKind.NONE;
        completionAlarmEndsAtElapsedMs = 0L;
        cancelCompletionNotification();
        sendAlarmDismissedBroadcast();
    }

    private void persistTimerState() {
        SharedPreferences prefs = getSharedPreferences(TIMER_STATE_PREFS, MODE_PRIVATE);
        prefs.edit()
            .putBoolean("timerActive", timerActive)
            .putBoolean("running", currentRunning)
            .putBoolean("overtime", currentOvertime)
            .putString("title", currentTitle)
            .putLong("endsAt", currentEndsAtMs)
            .putInt("remainingSec", currentRemainingSec)
            .putInt("alarmDurationSec", currentAlarmDurationSec)
            .putInt("alarmVolume", currentAlarmVolume)
            .putString("alarmPreset", currentAlarmPreset)
            .putBoolean("overtimeNudge15m", currentOvertimeNudge15m)
            .commit();
    }

    private void restoreTimerState(
        String titleFallback,
        int alarmDurationFallback,
        int alarmVolumeFallback,
        String presetFallback,
        boolean nudgeFallback
    ) {
        SharedPreferences prefs = getSharedPreferences(TIMER_STATE_PREFS, MODE_PRIVATE);
        timerActive = prefs.getBoolean("timerActive", false);
        currentRunning = prefs.getBoolean("running", false);
        currentOvertime = prefs.getBoolean("overtime", false);
        currentTitle = prefs.getString("title", "Deep Focus");
        if (titleFallback != null && !titleFallback.trim().isEmpty()) currentTitle = titleFallback;
        currentEndsAtMs = prefs.getLong("endsAt", 0L);
        currentRemainingSec = prefs.getInt("remainingSec", 0);
        currentAlarmDurationSec = prefs.getInt("alarmDurationSec", alarmDurationFallback);
        if (currentAlarmDurationSec < 10) currentAlarmDurationSec = 30;
        currentAlarmVolume = FocusAlarmAudio.clampVolumePercent(
            prefs.getInt("alarmVolume", alarmVolumeFallback)
        );
        currentAlarmPreset = prefs.getString("alarmPreset", "chime");
        if (presetFallback != null && !presetFallback.trim().isEmpty()) currentAlarmPreset = presetFallback;
        currentOvertimeNudge15m = prefs.getBoolean("overtimeNudge15m", nudgeFallback);
    }

    private void clearPersistedTimerState() {
        SharedPreferences prefs = getSharedPreferences(TIMER_STATE_PREFS, MODE_PRIVATE);
        SharedPreferences.Editor editor = prefs.edit();
        editor
            .remove("timerActive")
            .remove("running")
            .remove("overtime")
            .remove("title")
            .remove("endsAt")
            .remove("remainingSec")
            .remove("alarmDurationSec")
            .remove("alarmVolume")
            .remove("alarmPreset")
            .remove("overtimeNudge15m")
            .commit();
    }

    private FocusAlarmScheduler alarmScheduler;

    private FocusAlarmScheduler alarmScheduler() {
        if (alarmScheduler == null) {
            alarmScheduler = new FocusAlarmScheduler(this, handler);
        }
        return alarmScheduler;
    }

    private void scheduleCompletionAlarm(long endsAtMs, String title, int alarmSec, int alarmVolume, String preset) {
        alarmScheduler().scheduleCompletionAlarm(endsAtMs, title, alarmSec, alarmVolume, preset);
    }

    private void cancelCompletionAlarm() {
        alarmScheduler().cancelCompletionAlarm(currentTitle, currentAlarmDurationSec, currentAlarmVolume, currentAlarmPreset);
    }

    private FocusAlarmAudio alarmAudio;

    private FocusAlarmAudio audio() {
        if (alarmAudio == null) {
            alarmAudio = new FocusAlarmAudio(this, handler);
        }
        return alarmAudio;
    }

    private void startContinuousAlarm(int durationSec, int alarmVolume, String preset) {
        int safeDurationSec = Math.max(5, Math.min(120, durationSec));
        activeAlarmKind = AlarmKind.COMPLETION;
        completionAlarmEndsAtElapsedMs = SystemClock.elapsedRealtime() + safeDurationSec * 1000L;
        audio().startContinuousAlarm(safeDurationSec, alarmVolume, preset, false, false, this::onAlarmEndedOrSilenced);
    }

    private void stopAlarmSound() {
        activeAlarmKind = AlarmKind.NONE;
        completionAlarmEndsAtElapsedMs = 0L;
        if (alarmAudio != null) {
            alarmAudio.stopAlarmSound();
        }
    }

    private FocusNotificationFactory notificationFactory;

    private FocusNotificationFactory notifications() {
        if (notificationFactory == null) {
            notificationFactory = new FocusNotificationFactory(this);
        }
        return notificationFactory;
    }

    private void showCompletionNotification(String taskTitle) {
        notifications().showCompletionNotification(taskTitle);
    }

    private void cancelCompletionNotification() {
        notifications().cancelCompletionNotification();
    }

    private Notification buildOngoingNotification(boolean running, String taskTitle, long endsAtEpochMs, int remainingSec, boolean isOvertime) {
        return notifications().buildOngoingNotification(running, taskTitle, endsAtEpochMs, remainingSec, isOvertime);
    }

    private FocusBubbleController bubbleController;

    private FocusBubbleController bubble() {
        if (bubbleController == null) {
            bubbleController = new FocusBubbleController(this, handler);
        }
        return bubbleController;
    }

    private void showBubble() {
        bubble().show();
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (bubbleController != null) {
            bubbleController.onConfigurationChanged(newConfig);
        }
    }

    private void updateBubbleText() {
        if (bubbleController != null) {
            bubbleController.updateTimerText();
        }
    }

    void dismissBubbleAndStopIfCompleted() {
        hideBubble();
        if (!currentRunning && currentRemainingSec == 0) {
            boolean wasRinging = alarmRinging;
            timerActive = false;
            clearPersistedTimerState();
            cancelCompletionAlarm();
            stopAlarmSound();
            cancelCompletionNotification();
            if (wasRinging) {
                sendAlarmDismissedBroadcast();
            }
            stopForegroundCompat();
            stopSelf();
        }
    }

    private void hideBubble() {
        if (bubbleController != null) {
            bubbleController.hide();
        }
    }

    @Override
    public void onDestroy() {
        boolean wasTimerActive = timerActive;
        timerActive = false;
        if (!wasTimerActive) {
            cancelCompletionAlarm();
            if (alarmScheduler != null) {
                alarmScheduler.cancelOvertimeNudge();
            }
        } else if (alarmScheduler != null) {
            alarmScheduler.cancelLocalCallbacks();
        }
        stopAlarmSound();
        hideBubble();
        super.onDestroy();
    }
}
