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

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(context, COMPLETION_CHANNEL_ID)
            : new Notification.Builder(context);

        builder
            .setSmallIcon(R.drawable.ic_stat_tessera)
            .setContentTitle("Focus Target Reached!")
            .setContentText(taskTitle + " — Open to Extend, Continue OT, or Done")
            .setContentIntent(openPi)
            .setDeleteIntent(dismissPi)
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_ALARM);

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            builder.setPriority(Notification.PRIORITY_HIGH);
        }

        builder.addAction(new Notification.Action.Builder(0, "Dismiss Alarm", dismissPi).build());
        nm.notify(COMPLETION_NOTIFICATION_ID, builder.build());
    }

    void showSimpleAlertNotification(String title, String body) {
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        ensureCompletionChannel(nm);

        int piFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
            ? PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
            : PendingIntent.FLAG_UPDATE_CURRENT;

        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.putExtra(TesseraFocusService.EXTRA_FROM_NOTIFICATION, true);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPi = PendingIntent.getActivity(context, 12, openIntent, piFlags);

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
        nm.notify(BREAK_NOTIFICATION_ID, builder.build());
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
        }
    }

    Notification buildOngoingNotification(boolean running, String taskTitle, long endsAtEpochMs, int remainingSec, boolean isOvertime) {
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

        Intent launchIntent = new Intent(context, MainActivity.class);
        if (!running && remainingSec == 0) {
            launchIntent.putExtra(TesseraFocusService.EXTRA_FROM_NOTIFICATION, true);
        }
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
            ? PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
            : PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent pi = PendingIntent.getActivity(context, (!running && remainingSec == 0) ? 1 : 0, launchIntent, piFlags);

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(context, FOCUS_CHANNEL_ID)
            : new Notification.Builder(context);

        builder
            .setSmallIcon(R.drawable.ic_stat_tessera)
            .setContentTitle(taskTitle)
            .setContentIntent(pi)
            .setOngoing(running)
            .setOnlyAlertOnce(true);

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
                    builder.setContentText("Target reached · Tap to Extend or Done");
                    builder.setUsesChronometer(false);
                }
            } else {
                builder.setContentText("Overtime active");
                builder.setWhen(Math.min(now, endsAtEpochMs));
                builder.setShowWhen(true);
                builder.setUsesChronometer(true);
            }
        } else if (remainingSec == 0) {
            builder.setContentText("Target reached · Tap to Extend or Done");
            builder.setUsesChronometer(false);
        } else {
            int mm = Math.max(0, remainingSec) / 60;
            int ss = Math.max(0, remainingSec) % 60;
            builder.setContentText(String.format("Paused · %02d:%02d left", mm, ss));
            builder.setUsesChronometer(false);
        }

        return builder.build();
    }
}
