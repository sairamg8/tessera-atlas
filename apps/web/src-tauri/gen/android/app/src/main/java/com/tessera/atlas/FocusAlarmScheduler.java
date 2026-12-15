package com.tessera.atlas;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Handler;

final class FocusAlarmScheduler {
    private static final int ALARM_PENDING_INTENT_RC = TesseraFocusService.ALARM_PENDING_INTENT_RC;
    private static final int BREAK_ALARM_RC = TesseraFocusService.BREAK_ALARM_PENDING_INTENT_RC;
    private static final int OVERTIME_NUDGE_RC = TesseraFocusService.OVERTIME_NUDGE_PENDING_INTENT_RC;
    private static final int ALARM_SHOW_ACTIVITY_RC = 4107;

    private final TesseraFocusService service;
    private final Handler handler;
    private Runnable completionRunnable;

    FocusAlarmScheduler(TesseraFocusService service, Handler handler) {
        this.service = service;
        this.handler = handler;
    }

    private PendingIntent buildAlarmPendingIntent(String title, int alarmSec, int alarmVolume, String preset) {
        Intent alarmIntent = new Intent(service, TesseraAlarmReceiver.class);
        alarmIntent.setAction(TesseraFocusService.ACTION_ALARM_FIRED);
        alarmIntent.putExtra(TesseraFocusService.EXTRA_TITLE, title);
        alarmIntent.putExtra(TesseraFocusService.EXTRA_ALARM_DURATION_SEC, alarmSec);
        alarmIntent.putExtra(TesseraFocusService.EXTRA_ALARM_VOLUME, alarmVolume);
        alarmIntent.putExtra(TesseraFocusService.EXTRA_ALARM_PRESET, preset != null ? preset : "chime");
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
            ? PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
            : PendingIntent.FLAG_UPDATE_CURRENT;
        return PendingIntent.getBroadcast(service, ALARM_PENDING_INTENT_RC, alarmIntent, flags);
    }

    private PendingIntent buildSimplePendingIntent(String action, int rc, String title, int alarmVolume, String preset) {
        return buildSimplePendingIntent(service, action, rc, title, alarmVolume, preset);
    }

    private static PendingIntent buildSimplePendingIntent(
        Context ctx,
        String action,
        int rc,
        String title,
        int alarmVolume,
        String preset
    ) {
        Intent intent = new Intent(ctx, TesseraAlarmReceiver.class);
        intent.setAction(action);
        intent.putExtra(TesseraFocusService.EXTRA_TITLE, title);
        intent.putExtra(TesseraFocusService.EXTRA_ALARM_VOLUME, alarmVolume);
        intent.putExtra(TesseraFocusService.EXTRA_ALARM_PRESET, preset != null ? preset : "chime");
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
            ? PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
            : PendingIntent.FLAG_UPDATE_CURRENT;
        return PendingIntent.getBroadcast(ctx, rc, intent, flags);
    }

    private PendingIntent buildShowActivityPendingIntent() {
        Intent showIntent = new Intent(service, MainActivity.class);
        showIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
            ? PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
            : PendingIntent.FLAG_UPDATE_CURRENT;
        return PendingIntent.getActivity(service, ALARM_SHOW_ACTIVITY_RC, showIntent, flags);
    }

    private void scheduleExactAt(AlarmManager am, long triggerAtMs, PendingIntent pi, boolean useAlarmClock) {
        if (am == null) return;
        try {
            boolean canExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms();
            if (canExact) {
                if (useAlarmClock && Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    try {
                        AlarmManager.AlarmClockInfo info = new AlarmManager.AlarmClockInfo(
                            triggerAtMs,
                            buildShowActivityPendingIntent()
                        );
                        am.setAlarmClock(info, pi);
                        return;
                    } catch (SecurityException ignoredAlarmClock) {
                    }
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
                } else {
                    am.setExact(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
                }
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
            } else {
                am.set(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
            }
        } catch (SecurityException ignored) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
            }
        }
    }

    void scheduleCompletionAlarm(long endsAtMs, String title, int alarmSec, int alarmVolume, String preset) {
        AlarmManager am = (AlarmManager) service.getSystemService(Context.ALARM_SERVICE);
        if (am != null) {
            PendingIntent pi = buildAlarmPendingIntent(title, alarmSec, alarmVolume, preset);
            scheduleExactAt(am, endsAtMs, pi, true);
        }

        if (completionRunnable != null) {
            handler.removeCallbacks(completionRunnable);
        }
        long delayMs = Math.max(0L, endsAtMs - System.currentTimeMillis());
        completionRunnable = () -> service.onTimerCompleted(title, alarmSec, alarmVolume, preset);
        handler.postDelayed(completionRunnable, delayMs);
    }

    void cancelLocalCallbacks() {
        if (completionRunnable != null) {
            handler.removeCallbacks(completionRunnable);
            completionRunnable = null;
        }
    }

    static void cancelPendingBroadcast(Context ctx, String action, int rc) {
        if (ctx == null || action == null) return;
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        Intent intent = new Intent(ctx, TesseraAlarmReceiver.class);
        intent.setAction(action);
        int flags = PendingIntent.FLAG_NO_CREATE;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pi = PendingIntent.getBroadcast(ctx, rc, intent, flags);
        if (pi != null) {
            if (am != null) {
                am.cancel(pi);
            }
            pi.cancel();
        }
    }

    void cancelCompletionAlarm(String title, int alarmSec, int alarmVolume, String preset) {
        cancelLocalCallbacks();
        cancelCompletionAlarm(service);
    }

    static void cancelCompletionAlarm(Context ctx) {
        cancelPendingBroadcast(ctx, TesseraFocusService.ACTION_ALARM_FIRED, ALARM_PENDING_INTENT_RC);
    }

    void scheduleBreakAlarm(long endsAtMs, String label, int alarmVolume, String preset) {
        AlarmManager am = (AlarmManager) service.getSystemService(Context.ALARM_SERVICE);
        if (am != null) {
            PendingIntent pi = buildSimplePendingIntent(
                TesseraFocusService.ACTION_BREAK_FIRED,
                BREAK_ALARM_RC,
                label,
                alarmVolume,
                preset
            );
            scheduleExactAt(am, endsAtMs, pi, true);
        }
    }

    void cancelBreakAlarm() {
        cancelBreakAlarm(service);
    }

    static void cancelBreakAlarm(Context ctx) {
        cancelPendingBroadcast(ctx, TesseraFocusService.ACTION_BREAK_FIRED, BREAK_ALARM_RC);
    }

    void scheduleOvertimeNudge(long triggerAtMs, String title, int alarmVolume, String preset) {
        AlarmManager am = (AlarmManager) service.getSystemService(Context.ALARM_SERVICE);
        if (am != null) {
            PendingIntent pi = buildSimplePendingIntent(
                TesseraFocusService.ACTION_OVERTIME_NUDGE_FIRED,
                OVERTIME_NUDGE_RC,
                title,
                alarmVolume,
                preset
            );
            scheduleExactAt(am, triggerAtMs, pi, false);
        }
    }

    void cancelOvertimeNudge() {
        cancelOvertimeNudge(service);
    }

    static void cancelOvertimeNudge(Context ctx) {
        cancelPendingBroadcast(ctx, TesseraFocusService.ACTION_OVERTIME_NUDGE_FIRED, OVERTIME_NUDGE_RC);
    }
}
