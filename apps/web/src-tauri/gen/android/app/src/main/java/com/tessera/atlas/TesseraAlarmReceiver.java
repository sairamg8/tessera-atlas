package com.tessera.atlas;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

public class TesseraAlarmReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();

        if (TesseraFocusService.ACTION_ALARM_FIRED.equals(action)
            || TesseraFocusService.ACTION_BREAK_FIRED.equals(action)
            || TesseraFocusService.ACTION_OVERTIME_NUDGE_FIRED.equals(action)) {
            Intent svc = new Intent(context, TesseraFocusService.class);
            svc.setAction(action);
            svc.putExtra(TesseraFocusService.EXTRA_TITLE, intent.getStringExtra(TesseraFocusService.EXTRA_TITLE));
            svc.putExtra(TesseraFocusService.EXTRA_ALARM_DURATION_SEC, intent.getIntExtra(TesseraFocusService.EXTRA_ALARM_DURATION_SEC, 30));
            svc.putExtra(TesseraFocusService.EXTRA_ALARM_VOLUME, intent.getIntExtra(TesseraFocusService.EXTRA_ALARM_VOLUME, TesseraFocusService.DEFAULT_ALARM_VOLUME));
            svc.putExtra(TesseraFocusService.EXTRA_ALARM_PRESET, intent.getStringExtra(TesseraFocusService.EXTRA_ALARM_PRESET));
            svc.putExtra(TesseraFocusService.EXTRA_STARTED_AS_FOREGROUND, true);
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(svc);
                } else {
                    context.startService(svc);
                }
            } catch (Exception err) {
                android.util.Log.w("TesseraAlarmReceiver", "FGS start failed; executing direct notification fallback", err);
                FocusNotificationFactory nf = new FocusNotificationFactory(context);
                String rawTitle = intent.getStringExtra(TesseraFocusService.EXTRA_TITLE);
                if (TesseraFocusService.ACTION_ALARM_FIRED.equals(action)) {
                    android.content.SharedPreferences prefs = context.getSharedPreferences(
                        TesseraFocusService.TIMER_STATE_PREFS, Context.MODE_PRIVATE
                    );
                    if (prefs.getBoolean("timerActive", false)) {
                        prefs.edit().putBoolean("running", false).putInt("remainingSec", 0).commit();
                    }
                    String safeTitle = (rawTitle == null || rawTitle.trim().isEmpty()) ? "Deep Focus" : rawTitle;
                    nf.showCompletionNotification(safeTitle);
                    Intent completedBroadcast = new Intent(TesseraFocusService.ACTION_FOCUS_COMPLETED);
                    completedBroadcast.setPackage(context.getPackageName());
                    completedBroadcast.putExtra(TesseraFocusService.EXTRA_TITLE, safeTitle);
                    context.sendBroadcast(completedBroadcast);
                } else if (TesseraFocusService.ACTION_BREAK_FIRED.equals(action)) {
                    String safeBreak = (rawTitle == null || rawTitle.trim().isEmpty()) ? "Recharge Break" : rawTitle;
                    nf.showSimpleAlertNotification(
                        "Break Complete",
                        safeBreak + " finished — ready for your next focus block"
                    );
                } else if (TesseraFocusService.ACTION_OVERTIME_NUDGE_FIRED.equals(action)) {
                    String safeTitle = (rawTitle == null || rawTitle.trim().isEmpty()) ? "Deep Focus" : rawTitle;
                    nf.showOvertimeNudgeNotification(
                        "Tessera Atlas — Overtime (OT)",
                        safeTitle + " · Overtime reminder"
                    );
                }
            }
        } else if (TesseraFocusService.ACTION_NOTIFICATION_CONTROL.equals(action)) {
            String controlAction = intent.getStringExtra(TesseraFocusService.EXTRA_CONTROL_ACTION);
            if ("continue_ot".equals(controlAction) || "complete".equals(controlAction)) {
                NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    nm.cancel(FocusNotificationFactory.COMPLETION_NOTIFICATION_ID);
                    nm.cancel(FocusNotificationFactory.OVERTIME_NUDGE_NOTIFICATION_ID);
                }
            }
            Intent svc = new Intent(context, TesseraFocusService.class);
            svc.setAction(TesseraFocusService.ACTION_NOTIFICATION_CONTROL);
            svc.putExtra(TesseraFocusService.EXTRA_CONTROL_ACTION, controlAction);
            try {
                context.startService(svc);
            } catch (IllegalStateException e) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    svc.putExtra(TesseraFocusService.EXTRA_STARTED_AS_FOREGROUND, true);
                    try {
                        context.startForegroundService(svc);
                    } catch (Exception ignored) {
                    }
                }
            } catch (Exception ignored) {
            }
        } else if (TesseraFocusService.ACTION_DISMISS_ALARM.equals(action)) {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(FocusNotificationFactory.COMPLETION_NOTIFICATION_ID);
            }
            if (!FocusServiceLogic.shouldDispatchDismissAlarm(TesseraFocusService.isAlarmRinging())) {
                return;
            }
            Intent svc = new Intent(context, TesseraFocusService.class);
            svc.setAction(TesseraFocusService.ACTION_DISMISS_ALARM);
            try {
                context.startService(svc);
            } catch (IllegalStateException e) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    svc.putExtra(TesseraFocusService.EXTRA_STARTED_AS_FOREGROUND, true);
                    try {
                        context.startForegroundService(svc);
                    } catch (Exception ignored) {
                    }
                }
            } catch (Exception ignored) {
            }
        }
    }
}
