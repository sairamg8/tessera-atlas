package com.tessera.atlas;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

final class FocusNotificationFactory {
    static final int FOCUS_NOTIFICATION_ID = 4101;
    static final int COMPLETION_NOTIFICATION_ID = 4102;
    private static final int BREAK_NOTIFICATION_ID = 4104;
    static final int OVERTIME_NUDGE_NOTIFICATION_ID = 4105;
    private static final String FOCUS_CHANNEL_ID = "tessera_focus_channel";
    private static final String COMPLETION_CHANNEL_ID = "tessera_focus_completion_channel";

    private final Context context;

    FocusNotificationFactory(Context context) {
        this.context = context.getApplicationContext();
    }

    private void ensureCompletionChannel(NotificationManager nm) {
        if (nm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                COMPLETION_CHANNEL_ID,
                "Focus Timer Completion",
                NotificationManager.IMPORTANCE_HIGH
            );
            ch.setDescription("Alerts when your focus block finishes");
            ch.setSound(null, null);
            ch.enableVibration(true);
            nm.createNotificationChannel(ch);
        }
    }

    void showCompletionNotification(String taskTitle) {
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        ensureCompletionChannel(nm);

        int piFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
            ? PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
            : PendingIntent.FLAG_UPDATE_CURRENT;

        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.putExtra(TesseraFocusService.EXTRA_FROM_NOTIFICATION, true);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPi = PendingIntent.getActivity(context, 10, openIntent, piFlags);

        Intent dismissIntent = new Intent(context, TesseraAlarmReceiver.class);
        dismissIntent.setAction(TesseraFocusService.ACTION_DISMISS_ALARM);
        PendingIntent dismissPi = PendingIntent.getBroadcast(context, 11, dismissIntent, piFlags);

        PendingIntent continueOtPi = buildControlPendingIntent("continue_ot", 21, piFlags);
        PendingIntent completePi = buildControlPendingIntent("complete", 22, piFlags);

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(context, COMPLETION_CHANNEL_ID)
            : new Notification.Builder(context);

        builder
            .setSmallIcon(R.drawable.ic_stat_tessera)
            .setContentTitle("Focus Target Reached!")
            .setContentText(taskTitle + " — Complete, Extend, or Continue in Overtime (OT)")
            .setContentIntent(openPi)
            .setDeleteIntent(dismissPi)
            .setAutoCancel(false)
            .setCategory(Notification.CATEGORY_ALARM);

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            builder.setPriority(Notification.PRIORITY_HIGH);
        }

        builder.addAction(new Notification.Action.Builder(0, "Continue OT", continueOtPi).build());
        builder.addAction(new Notification.Action.Builder(0, "Complete", completePi).build());
        builder.addAction(new Notification.Action.Builder(0, "Silence", dismissPi).build());
        nm.notify(COMPLETION_NOTIFICATION_ID, builder.build());
    }

    private PendingIntent buildControlPendingIntent(String controlAction, int requestCode, int piFlags) {
        Intent intent = new Intent(context, TesseraAlarmReceiver.class);
        intent.setAction(TesseraFocusService.ACTION_NOTIFICATION_CONTROL);
        intent.putExtra(TesseraFocusService.EXTRA_CONTROL_ACTION, controlAction);
        return PendingIntent.getBroadcast(context, requestCode, intent, piFlags);
    }

    void showSimpleAlertNotification(String title, String body) {
        showAlertNotification(BREAK_NOTIFICATION_ID, 12, title, body);
    }

    Notification buildBreakAlertNotification(String title, String body) {
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        ensureCompletionChannel(nm);
        return buildAlertNotificationObject(12, title, body);
    }

    void showOvertimeNudgeNotification(String title, String body) {
        showAlertNotification(OVERTIME_NUDGE_NOTIFICATION_ID, 13, title, body);
    }

    private Notification buildAlertNotificationObject(int requestCode, String title, String body) {
        int piFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
            ? PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
            : PendingIntent.FLAG_UPDATE_CURRENT;

        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.putExtra(TesseraFocusService.EXTRA_FROM_NOTIFICATION, true);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPi = PendingIntent.getActivity(context, requestCode, openIntent, piFlags);

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(context, COMPLETION_CHANNEL_ID)
            : new Notification.Builder(context);

        builder
            .setSmallIcon(R.drawable.ic_stat_tessera)
            .setContentTitle(title)
            .setContentText(body)
            .setContentIntent(openPi)
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_ALARM);

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            builder.setPriority(Notification.PRIORITY_HIGH);
        }
        return builder.build();
    }

    private void showAlertNotification(int notifId, int requestCode, String title, String body) {
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        ensureCompletionChannel(nm);
        nm.notify(notifId, buildAlertNotificationObject(requestCode, title, body));
    }

    void cancelCompletionNotification() {
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.cancel(COMPLETION_NOTIFICATION_ID);
        }
    }

    void cancelAlertNotifications() {
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.cancel(COMPLETION_NOTIFICATION_ID);
            nm.cancel(BREAK_NOTIFICATION_ID);
            nm.cancel(OVERTIME_NUDGE_NOTIFICATION_ID);
        }
    }

    Notification buildOngoingNotification(boolean running, String taskTitle, long endsAtEpochMs, int remainingSec, boolean isOvertime) {
        return buildOngoingNotification(running, taskTitle, endsAtEpochMs, remainingSec, isOvertime, 0);
    }

    Notification buildOngoingNotification(boolean running, String taskTitle, long endsAtEpochMs, int remainingSec, boolean isOvertime, int overtimeSec) {
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                FOCUS_CHANNEL_ID,
                "Focus Timer",
                NotificationManager.IMPORTANCE_LOW
            );
            ch.setDescription("Live Pomodoro focus countdown & background session keeper");
            nm.createNotificationChannel(ch);
        }

        boolean isTimeUp = !running && remainingSec == 0 && !isOvertime;
        Intent launchIntent = new Intent(context, MainActivity.class);
        if (isTimeUp || isOvertime) {
            launchIntent.putExtra(TesseraFocusService.EXTRA_FROM_NOTIFICATION, true);
        }
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
            ? PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
            : PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent pi = PendingIntent.getActivity(context, isTimeUp ? 1 : 0, launchIntent, piFlags);

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(context, FOCUS_CHANNEL_ID)
            : new Notification.Builder(context);

        builder
            .setSmallIcon(R.drawable.ic_stat_tessera)
            .setContentTitle(isOvertime ? "Overtime (+OT) · " + taskTitle : taskTitle)
            .setContentIntent(pi)
            .setOngoing(running || isOvertime)
            .setOnlyAlertOnce(true);

        PendingIntent togglePi = buildControlPendingIntent("toggle_pause", 31, piFlags);
        PendingIntent continueOtPi = buildControlPendingIntent("continue_ot", 32, piFlags);
        PendingIntent completePi = buildControlPendingIntent("complete", 33, piFlags);

        if (running) {
            long now = System.currentTimeMillis();
            if (!isOvertime) {
                if (endsAtEpochMs > now) {
                    builder.setContentText("Focus running in background");
                    builder.setWhen(endsAtEpochMs);
                    builder.setShowWhen(true);
                    builder.setUsesChronometer(true);
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                        builder.setChronometerCountDown(true);
                    }
                } else {
                    builder.setContentText("Target reached · Tap to Extend or Complete");
                    builder.setUsesChronometer(false);
                }
            } else {
                builder.setContentText("Overtime (+OT) running — tap to Complete or Pause");
                builder.setWhen(Math.min(now, endsAtEpochMs));
                builder.setShowWhen(true);
                builder.setUsesChronometer(true);
            }
            builder.addAction(new Notification.Action.Builder(0, "Pause", togglePi).build());
            builder.addAction(new Notification.Action.Builder(0, "Complete", completePi).build());
        } else if (isTimeUp) {
            builder.setContentText("Target reached · Tap to Complete or Continue OT");
            builder.setUsesChronometer(false);
            builder.addAction(new Notification.Action.Builder(0, "Continue OT", continueOtPi).build());
            builder.addAction(new Notification.Action.Builder(0, "Complete", completePi).build());
        } else if (isOvertime) {
            int otMin = Math.max(0, overtimeSec) / 60;
            int otSec = Math.max(0, overtimeSec) % 60;
            builder.setContentText(String.format("Paused in Overtime (+%02d:%02d OT)", otMin, otSec));
            builder.setUsesChronometer(false);
            builder.addAction(new Notification.Action.Builder(0, "Resume OT", togglePi).build());
            builder.addAction(new Notification.Action.Builder(0, "Complete", completePi).build());
        } else {
            int mm = Math.max(0, remainingSec) / 60;
            int ss = Math.max(0, remainingSec) % 60;
            builder.setContentText(String.format("Paused · %02d:%02d left", mm, ss));
            builder.setUsesChronometer(false);
            builder.addAction(new Notification.Action.Builder(0, "Resume", togglePi).build());
            builder.addAction(new Notification.Action.Builder(0, "Complete", completePi).build());
        }

        return builder.build();
    }
}
