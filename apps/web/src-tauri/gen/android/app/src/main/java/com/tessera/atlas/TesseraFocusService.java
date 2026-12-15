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
import org.json.JSONArray;
import org.json.JSONObject;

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
    public static final String ACTION_NOTIFICATION_CONTROL = "com.tessera.atlas.ACTION_NOTIFICATION_CONTROL";
    public static final String ACTION_NATIVE_FOCUS_ACTION = "com.tessera.atlas.ACTION_NATIVE_FOCUS_ACTION";

    public static final String EXTRA_RUNNING = "running";
    public static final String EXTRA_TITLE = "taskTitle";
    public static final String EXTRA_ENDS_AT = "endsAtEpochMs";
    public static final String EXTRA_REMAINING_SEC = "remainingSec";
    public static final String EXTRA_OVERTIME_SEC = "overtimeSec";
    public static final String EXTRA_CONTROL_ACTION = "controlAction";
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
        COMPLETION,
        BREAK,
        OVERTIME_NUDGE
    }

    private static volatile boolean timerActive = false;
    static volatile boolean mainActivityAlive = false;
    static volatile boolean mainActivityResumed = false;
    static volatile boolean alarmRinging = false;
    private static volatile AlarmKind activeAlarmKind = AlarmKind.NONE;
    private static volatile long completionAlarmEndsAtElapsedMs = 0L;
    private static volatile TesseraFocusService activeInstance = null;

    public static boolean isTimerActive() {
        return timerActive;
    }

    static boolean isBubbleShowing() {
        TesseraFocusService inst = activeInstance;
        return inst != null && inst.bubbleController != null && inst.bubbleController.isShowing();
    }

    static TesseraFocusService getActiveInstanceForTest() {
        return activeInstance;
    }

    public static boolean hasActiveOrPersistedTimer(Context context) {
        boolean persistedActive = context != null && context
            .getSharedPreferences(TIMER_STATE_PREFS, MODE_PRIVATE)
            .getBoolean("timerActive", false);
        return FocusServiceLogic.hasActiveOrPersistedTimer(timerActive, persistedActive);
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
    int currentOvertimeSec = 0;
    private int currentAlarmDurationSec = 30;
    private int currentAlarmVolume = DEFAULT_ALARM_VOLUME;
    private String currentAlarmPreset = "chime";
    private boolean currentOvertimeNudge15m = false;

    @Override
    public void onCreate() {
        super.onCreate();
        activeInstance = this;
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
            long nowMs = System.currentTimeMillis();
            if (FocusServiceLogic.isExpiredCountdownTimer(
                timerActive, currentRunning, currentOvertime, currentEndsAtMs, nowMs
            )) {
                if (FocusServiceLogic.shouldRingCompletionOnExpiredRestore(currentEndsAtMs, nowMs)) {
                    onTimerCompleted(currentTitle, currentAlarmDurationSec, currentAlarmVolume, currentAlarmPreset);
                    return START_STICKY;
                }
                currentRunning = false;
                currentRemainingSec = 0;
                persistTimerState();
                Notification completedRestored = buildOngoingNotification(false, currentTitle, currentEndsAtMs, 0, false);
                startForegroundCompat(completedRestored);
                showCompletionNotification(currentTitle);
                updateBubbleText();
                return START_STICKY;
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
            if (activeAlarmKind == AlarmKind.BREAK) {
                stopAlarmSound();
                activeAlarmKind = AlarmKind.NONE;
            }
            if (!timerActive) {
                stopForegroundCompat();
                stopSelf(startId);
                return START_NOT_STICKY;
            }
            return START_STICKY;
        }

        if (ACTION_BREAK_FIRED.equals(action)) {
            boolean startedFg = intent.getBooleanExtra(EXTRA_STARTED_AS_FOREGROUND, false);
            String breakLabel = intent.getStringExtra(EXTRA_TITLE);
            String safeBreakLabel = (breakLabel == null || breakLabel.trim().isEmpty()) ? "Recharge Break" : breakLabel;
            int breakVol = FocusAlarmAudio.clampVolumePercent(
                intent.getIntExtra(EXTRA_ALARM_VOLUME, currentAlarmVolume)
            );
            String breakPreset = intent.getStringExtra(EXTRA_ALARM_PRESET);
            String breakBody = safeBreakLabel + " finished — ready for your next focus block";
            if (startedFg) {
                if (timerActive) {
                    Notification ongoing = buildOngoingNotification(
                        currentRunning, currentTitle, currentEndsAtMs, currentRemainingSec, currentOvertime
                    );
                    startForegroundCompat(ongoing);
                } else {
                    Notification breakFg = notifications().buildBreakAlertNotification("Break Complete", breakBody);
                    startForegroundCompat(breakFg);
                }
            }
            notifications().showSimpleAlertNotification("Break Complete", breakBody);
            activeAlarmKind = AlarmKind.BREAK;
            audio().startContinuousAlarm(8, breakVol, breakPreset, false, true, () -> {
                if (activeAlarmKind == AlarmKind.BREAK) {
                    activeAlarmKind = AlarmKind.NONE;
                }
                if (!timerActive) {
                    stopForegroundCompat();
                    stopSelf(startId);
                }
            });
            return timerActive ? START_STICKY : START_NOT_STICKY;
        }

        if (ACTION_OVERTIME_NUDGE_FIRED.equals(action)) {
            boolean startedFg = intent.getBooleanExtra(EXTRA_STARTED_AS_FOREGROUND, false);
            if (!timerActive) {
                restoreTimerState(null, 30, DEFAULT_ALARM_VOLUME, "chime", false);
            }
            FocusServiceLogic.OvertimeNudgeOutcome outcome = FocusServiceLogic.resolveOvertimeNudgeOutcome(
                timerActive,
                currentRunning,
                currentOvertime,
                currentOvertimeNudge15m
            );
            if (outcome == FocusServiceLogic.OvertimeNudgeOutcome.STOP_INACTIVE) {
                finishStubForegroundAndStop(startId, startedFg);
                return START_NOT_STICKY;
            }
            if (outcome == FocusServiceLogic.OvertimeNudgeOutcome.KEEP_FOREGROUND_NO_NUDGE) {
                Notification ongoing = buildOngoingNotification(
                    currentRunning, currentTitle, currentEndsAtMs, currentRemainingSec, currentOvertime
                );
                startForegroundCompat(ongoing);
                updateBubbleText();
                return START_STICKY;
            }
            Notification ongoing = buildOngoingNotification(true, currentTitle, currentEndsAtMs, currentRemainingSec, true);
            startForegroundCompat(ongoing);
            long elapsedOtMs = Math.max(0L, System.currentTimeMillis() - currentEndsAtMs);
            long bucket = Math.max(1L, elapsedOtMs / 900_000L);
            notifications().showOvertimeNudgeNotification(
                "Tessera Atlas — Overtime (OT)",
                currentTitle + " · +" + (bucket * 15L) + "m extra focused"
            );
            activeAlarmKind = AlarmKind.OVERTIME_NUDGE;
            audio().startContinuousAlarm(6, currentAlarmVolume, currentAlarmPreset, false, true, () -> {
                if (activeAlarmKind == AlarmKind.OVERTIME_NUDGE) {
                    activeAlarmKind = AlarmKind.NONE;
                }
            });
            long nextNudgeAt = currentEndsAtMs + (bucket + 1L) * 900_000L;
            alarmScheduler().scheduleOvertimeNudge(nextNudgeAt, currentTitle, currentAlarmVolume, currentAlarmPreset);
            return START_STICKY;
        }

        if (ACTION_NOTIFICATION_CONTROL.equals(action)) {
            boolean startedFg = intent.getBooleanExtra(EXTRA_STARTED_AS_FOREGROUND, false);
            String controlAction = intent.getStringExtra(EXTRA_CONTROL_ACTION);
            boolean wasForeground = timerActive;
            if (!timerActive) {
                restoreTimerState(null, 30, DEFAULT_ALARM_VOLUME, "chime", false);
            }
            if (alarmRinging) {
                stopAlarmSound();
                sendAlarmDismissedBroadcast();
            }
            notifications().cancelAlertNotifications();
            if (controlAction != null && !controlAction.isEmpty()) {
                if (mainActivityResumed) {
                    Intent act = new Intent(ACTION_NATIVE_FOCUS_ACTION);
                    act.setPackage(getPackageName());
                    act.putExtra(EXTRA_CONTROL_ACTION, controlAction);
                    sendBroadcast(act);
                    if (startedFg && !timerActive) {
                        finishStubForegroundAndStop(startId, true);
                        return START_NOT_STICKY;
                    }
                } else {
                    long nowMs = System.currentTimeMillis();
                    appendPendingNativeControlAction(controlAction, nowMs);
                    if ("complete".equals(controlAction)) {
                        timerActive = false;
                        clearPersistedTimerState();
                        cancelCompletionAlarm();
                        alarmScheduler().cancelOvertimeNudge();
                        hideBubble();
                        if (wasForeground) {
                            stopForegroundCompat();
                            stopSelf(startId);
                        } else {
                            finishStubForegroundAndStop(startId, startedFg);
                        }
                        return START_NOT_STICKY;
                    } else if ("continue_ot".equals(controlAction) && timerActive) {
                        currentRunning = true;
                        currentOvertime = true;
                        currentRemainingSec = 0;
                        int ot = Math.max(0, currentOvertimeSec);
                        currentEndsAtMs = nowMs - ot * 1000L;
                        persistTimerState();
                        startForegroundCompat(buildOngoingNotification(true, currentTitle, currentEndsAtMs, 0, true, ot));
                        if (bubbleController != null) bubbleController.updateTimerText();
                        if (currentOvertimeNudge15m) {
                            long nextNudgeAt = currentEndsAtMs + ((ot / 900L) + 1L) * 900_000L;
                            alarmScheduler().scheduleOvertimeNudge(nextNudgeAt, currentTitle, currentAlarmVolume, currentAlarmPreset);
                        }
                        return START_STICKY;
                    } else if ("toggle_pause".equals(controlAction) && timerActive) {
                        if (currentRunning) {
                            if (currentOvertime) {
                                currentOvertimeSec = (int) Math.max(0L, (nowMs - currentEndsAtMs) / 1000L);
                                currentRemainingSec = 0;
                                alarmScheduler().cancelOvertimeNudge();
                            } else {
                                currentRemainingSec = (int) Math.max(0L, (currentEndsAtMs - nowMs + 999L) / 1000L);
                                cancelCompletionAlarm();
                            }
                            currentRunning = false;
                        } else {
                            currentRunning = true;
                            if (currentOvertime) {
                                int ot = Math.max(0, currentOvertimeSec);
                                currentEndsAtMs = nowMs - ot * 1000L;
                                if (currentOvertimeNudge15m) {
                                    long nextNudgeAt = currentEndsAtMs + ((ot / 900L) + 1L) * 900_000L;
                                    alarmScheduler().scheduleOvertimeNudge(nextNudgeAt, currentTitle, currentAlarmVolume, currentAlarmPreset);
                                }
                            } else {
                                int rem = Math.max(1, currentRemainingSec);
                                currentEndsAtMs = nowMs + rem * 1000L;
                                scheduleCompletionAlarm(currentEndsAtMs, currentTitle, currentAlarmDurationSec, currentAlarmVolume, currentAlarmPreset);
                            }
                        }
                        persistTimerState();
                        startForegroundCompat(buildOngoingNotification(currentRunning, currentTitle, currentEndsAtMs, currentRemainingSec, currentOvertime, currentOvertimeSec));
                        if (bubbleController != null) bubbleController.updateTimerText();
                        return START_STICKY;
                    } else if (startedFg && !timerActive) {
                        finishStubForegroundAndStop(startId, true);
                        return START_NOT_STICKY;
                    }
                }
            }
            return timerActive ? START_STICKY : START_NOT_STICKY;
        }

        if (ACTION_STOP.equals(action)) {
            boolean wasRinging = alarmRinging;
            timerActive = false;
            clearPersistedTimerState();
            cancelCompletionAlarm();
            alarmScheduler().cancelOvertimeNudge();
            stopAlarmSound();
            notifications().cancelAlertNotifications();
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
            if (FocusServiceLogic.shouldCancelCompletionAlarmOnDismiss(
                timerActive, currentRunning, currentOvertime, currentEndsAtMs, System.currentTimeMillis()
            )) {
                cancelCompletionAlarm();
            }
            stopAlarmSound();
            cancelCompletionNotification();
            sendAlarmDismissedBroadcast();
            if (!timerActive) {
                finishStubForegroundAndStop(startId, startedFg);
                return START_NOT_STICKY;
            }
            Notification ongoing = buildOngoingNotification(currentRunning, currentTitle, currentEndsAtMs, currentRemainingSec, currentOvertime);
            startForegroundCompat(ongoing);
            return START_STICKY;
        }

        if (ACTION_ALARM_FIRED.equals(action)) {
            boolean startedFg = intent.getBooleanExtra(EXTRA_STARTED_AS_FOREGROUND, false);
            if (!timerActive) {
                String titleExtra = intent.getStringExtra(EXTRA_TITLE);
                int alarmSec = intent.getIntExtra(EXTRA_ALARM_DURATION_SEC, currentAlarmDurationSec);
                if (alarmSec < 5) alarmSec = 30;
                int alarmVol = intent.getIntExtra(EXTRA_ALARM_VOLUME, currentAlarmVolume);
                String presetExtra = intent.getStringExtra(EXTRA_ALARM_PRESET);
                restoreTimerState(titleExtra, alarmSec, alarmVol, presetExtra, currentOvertimeNudge15m);
            }

            FocusServiceLogic.AlarmFiredOutcome outcome = FocusServiceLogic.resolveAlarmFiredOutcome(
                timerActive,
                currentRunning,
                currentOvertime,
                currentEndsAtMs,
                System.currentTimeMillis()
            );

            if (outcome == FocusServiceLogic.AlarmFiredOutcome.STOP_INACTIVE) {
                finishStubForegroundAndStop(startId, startedFg);
                return START_NOT_STICKY;
            }

            if (outcome == FocusServiceLogic.AlarmFiredOutcome.KEEP_FOREGROUND_NO_ALARM) {
                Notification ongoing = buildOngoingNotification(
                    currentRunning, currentTitle, currentEndsAtMs, currentRemainingSec, currentOvertime
                );
                startForegroundCompat(ongoing);
                updateBubbleText();
                return START_STICKY;
            }

            if (outcome == FocusServiceLogic.AlarmFiredOutcome.RESCHEDULE_FUTURE_ALARM) {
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
            boolean enabled = isFloatingBubbleEnabled(this);
            android.util.Log.d("TesseraFocusService", "ACTION_SHOW_BUBBLE: startedFg=" + startedFg + " enabled=" + enabled + " timerActive=" + timerActive);
            if (!enabled) {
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
            boolean wasActiveInMemory = timerActive;
            if (!timerActive) {
                restoreTimerState(null, 30, DEFAULT_ALARM_VOLUME, "chime", false);
            }
            if (timerActive) {
                if (!wasActiveInMemory && FocusServiceLogic.isExpiredCountdownTimer(
                    timerActive, currentRunning, currentOvertime, currentEndsAtMs, System.currentTimeMillis()
                )) {
                    currentRunning = false;
                    currentRemainingSec = 0;
                    persistTimerState();
                }
                if (FocusServiceLogic.shouldStartForegroundOnShowBubble(startedFg, wasActiveInMemory)) {
                    Notification ongoing = buildOngoingNotification(currentRunning, currentTitle, currentEndsAtMs, currentRemainingSec, currentOvertime);
                    startForegroundCompat(ongoing);
                }
                if (!wasActiveInMemory) {
                    scheduleActiveAlarmsIfNeeded();
                }
                showBubble();
                return START_STICKY;
            }
            android.util.Log.d("TesseraFocusService", "ACTION_SHOW_BUBBLE: no active or persisted timer, stopping");
            finishStubForegroundAndStop(startId, startedFg);
            return START_NOT_STICKY;
        }

        if (ACTION_HIDE_BUBBLE.equals(action)) {
            android.util.Log.d("TesseraFocusService", "ACTION_HIDE_BUBBLE: timerActive=" + timerActive + " alarmRinging=" + alarmRinging);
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
        currentOvertimeSec = Math.max(0, intent.getIntExtra(EXTRA_OVERTIME_SEC, 0));
        currentAlarmDurationSec = intent.getIntExtra(EXTRA_ALARM_DURATION_SEC, 30);
        if (currentAlarmDurationSec < 5) currentAlarmDurationSec = 30;
        currentAlarmVolume = FocusAlarmAudio.clampVolumePercent(
            intent.getIntExtra(EXTRA_ALARM_VOLUME, DEFAULT_ALARM_VOLUME)
        );
        String presetExtra = intent.getStringExtra(EXTRA_ALARM_PRESET);
        currentAlarmPreset = (presetExtra == null || presetExtra.trim().isEmpty()) ? "chime" : presetExtra;
        currentOvertimeNudge15m = intent.getBooleanExtra(EXTRA_OVERTIME_NUDGE, false);
        currentOvertime = intent.getBooleanExtra(EXTRA_IS_OVERTIME, false);
        persistTimerState();

        if (currentRunning) {
            cancelCompletionNotification();
            if (FocusServiceLogic.shouldStopCompletionAlarmOnUpdate(
                currentRunning,
                alarmRinging,
                activeAlarmKind == AlarmKind.PREVIEW,
                activeAlarmKind == AlarmKind.COMPLETION
            )) {
                stopAlarmSound();
                sendAlarmDismissedBroadcast();
            }
        }

        Notification notification = buildOngoingNotification(currentRunning, currentTitle, currentEndsAtMs, currentRemainingSec, currentOvertime, currentOvertimeSec);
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
        boolean naturalEnd = activeAlarmKind == AlarmKind.COMPLETION && SystemClock.elapsedRealtime() >= completionAlarmEndsAtElapsedMs;
        activeAlarmKind = AlarmKind.NONE;
        completionAlarmEndsAtElapsedMs = 0L;
        if (!naturalEnd) {
            cancelCompletionNotification();
        }
        sendAlarmDismissedBroadcast();
    }

    private void appendPendingNativeControlAction(String controlAction, long atMs) {
        SharedPreferences prefs = getSharedPreferences(TIMER_STATE_PREFS, MODE_PRIVATE);
        JSONArray queue;
        try {
            String raw = prefs.getString("pending_native_control_actions", null);
            queue = (raw != null && !raw.isEmpty()) ? new JSONArray(raw) : new JSONArray();
        } catch (Exception ignored) {
            queue = new JSONArray();
        }
        try {
            queue.put(new JSONObject().put("action", controlAction).put("atMs", atMs));
        } catch (Exception ignored) {
        }
        prefs.edit()
            .putString("pending_native_control_action", controlAction)
            .putString("pending_native_control_actions", queue.toString())
            .commit();
    }

    private void persistTimerState() {
        SharedPreferences prefs = getSharedPreferences(TIMER_STATE_PREFS, MODE_PRIVATE);
        prefs.edit()
            .putBoolean("timerActive", timerActive)
            .putBoolean("running", currentRunning)
            .putBoolean("overtime", currentOvertime)
            .putInt("overtimeSec", currentOvertimeSec)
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
        currentOvertimeSec = Math.max(0, prefs.getInt("overtimeSec", 0));
        currentTitle = FocusServiceLogic.resolveFallbackString(
            prefs.getString("title", null),
            titleFallback,
            "Deep Focus"
        );
        currentEndsAtMs = prefs.getLong("endsAt", 0L);
        currentRemainingSec = prefs.getInt("remainingSec", 0);
        currentAlarmDurationSec = prefs.getInt("alarmDurationSec", alarmDurationFallback);
        if (currentAlarmDurationSec < 5) currentAlarmDurationSec = 30;
        currentAlarmVolume = FocusAlarmAudio.clampVolumePercent(
            prefs.getInt("alarmVolume", alarmVolumeFallback)
        );
        currentAlarmPreset = FocusServiceLogic.resolveFallbackString(
            prefs.getString("alarmPreset", null),
            presetFallback,
            "chime"
        );
        currentOvertimeNudge15m = prefs.getBoolean("overtimeNudge15m", nudgeFallback);
    }

    private void clearPersistedTimerState() {
        clearPersistedTimerState(this);
    }

    static void clearPersistedTimerState(Context context) {
        if (context == null) return;
        SharedPreferences prefs = context.getSharedPreferences(TIMER_STATE_PREFS, MODE_PRIVATE);
        SharedPreferences.Editor editor = prefs.edit();
        editor
            .remove("timerActive")
            .remove("running")
            .remove("overtime")
            .remove("overtimeSec")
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
        return notifications().buildOngoingNotification(running, taskTitle, endsAtEpochMs, remainingSec, isOvertime, currentOvertimeSec);
    }

    private Notification buildOngoingNotification(boolean running, String taskTitle, long endsAtEpochMs, int remainingSec, boolean isOvertime, int overtimeSec) {
        return notifications().buildOngoingNotification(running, taskTitle, endsAtEpochMs, remainingSec, isOvertime, overtimeSec);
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
        boolean wasRinging = alarmRinging;
        if (FocusServiceLogic.shouldStopAlarmOnBubbleTap(wasRinging)) {
            stopAlarmSound();
            notifications().cancelAlertNotifications();
            sendAlarmDismissedBroadcast();
        }
        if (!currentRunning && currentRemainingSec == 0 && !currentOvertime) {
            timerActive = false;
            clearPersistedTimerState();
            cancelCompletionAlarm();
            if (!wasRinging) {
                stopAlarmSound();
                notifications().cancelAlertNotifications();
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
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.onDestroy();
    }
}
