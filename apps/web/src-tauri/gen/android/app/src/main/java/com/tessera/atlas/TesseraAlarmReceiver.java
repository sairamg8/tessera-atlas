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
            } catch (Exception ignored) {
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
