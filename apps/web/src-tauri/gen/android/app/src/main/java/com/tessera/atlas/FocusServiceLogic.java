package com.tessera.atlas;

final class FocusServiceLogic {
    enum AlarmFiredOutcome {
        STOP_INACTIVE,
        KEEP_FOREGROUND_NO_ALARM,
        RESCHEDULE_FUTURE_ALARM,
        TRIGGER_COMPLETION
    }

    enum OvertimeNudgeOutcome {
        STOP_INACTIVE,
        KEEP_FOREGROUND_NO_NUDGE,
        TRIGGER_OVERTIME_NUDGE
    }

    private FocusServiceLogic() {
    }

    static boolean shouldDispatchDismissAlarm(boolean alarmRinging) {
        return alarmRinging;
    }

    static boolean shouldCancelCompletionAlarmOnDismiss(
        boolean timerActive,
        boolean currentRunning,
        boolean currentOvertime,
        long currentEndsAtMs,
        long nowMs
    ) {
        return !timerActive || !currentRunning || currentOvertime || currentEndsAtMs <= nowMs;
    }

    static boolean shouldStopCompletionAlarmOnUpdate(
        boolean currentRunning,
        boolean alarmRinging,
        boolean isPreviewAlarm,
        boolean isCompletionAlarm
    ) {
        if (!currentRunning) {
            return false;
        }
        return (alarmRinging && !isPreviewAlarm) || isCompletionAlarm;
    }

    static AlarmFiredOutcome resolveAlarmFiredOutcome(
        boolean timerActive,
        boolean currentRunning,
        boolean currentOvertime,
        long currentEndsAtMs,
        long nowMs
    ) {
        if (!timerActive) {
            return AlarmFiredOutcome.STOP_INACTIVE;
        }
        if (!currentRunning || currentOvertime) {
            return AlarmFiredOutcome.KEEP_FOREGROUND_NO_ALARM;
        }
        if (currentEndsAtMs > nowMs + 1000L) {
            return AlarmFiredOutcome.RESCHEDULE_FUTURE_ALARM;
        }
        return AlarmFiredOutcome.TRIGGER_COMPLETION;
    }

    static OvertimeNudgeOutcome resolveOvertimeNudgeOutcome(
        boolean timerActive,
        boolean currentRunning,
        boolean currentOvertime,
        boolean overtimeNudge15m
    ) {
        if (!timerActive) {
            return OvertimeNudgeOutcome.STOP_INACTIVE;
        }
        if (!currentRunning || !currentOvertime || !overtimeNudge15m) {
            return OvertimeNudgeOutcome.KEEP_FOREGROUND_NO_NUDGE;
        }
        return OvertimeNudgeOutcome.TRIGGER_OVERTIME_NUDGE;
    }

    static String resolveFallbackString(String persistedValue, String intentFallback, String defaultValue) {
        if (persistedValue != null && !persistedValue.trim().isEmpty()) {
            return persistedValue;
        }
        if (intentFallback != null && !intentFallback.trim().isEmpty()) {
            return intentFallback;
        }
        return defaultValue;
    }

    static boolean shouldStartForegroundOnShowBubble(boolean startedAsForeground, boolean wasActiveInMemory) {
        return startedAsForeground || !wasActiveInMemory;
    }

    static boolean hasActiveOrPersistedTimer(boolean inMemoryActive, boolean persistedActive) {
        return inMemoryActive || persistedActive;
    }

    static boolean shouldShowBubbleOnStop(
        boolean suppressNextBubbleOnStop,
        boolean activeOrPersistedTimer,
        boolean floatingBubbleEnabled
    ) {
        return !suppressNextBubbleOnStop && activeOrPersistedTimer && floatingBubbleEnabled;
    }

    static boolean isExpiredCountdownTimer(
        boolean timerActive,
        boolean currentRunning,
        boolean currentOvertime,
        long currentEndsAtMs,
        long nowMs
    ) {
        return timerActive && currentRunning && !currentOvertime && currentEndsAtMs > 0L && currentEndsAtMs <= nowMs;
    }

    static boolean shouldRingCompletionOnExpiredRestore(long currentEndsAtMs, long nowMs) {
        return currentEndsAtMs > 0L && nowMs >= currentEndsAtMs && (nowMs - currentEndsAtMs) <= 120_000L;
    }

    static boolean shouldStopAlarmOnBubbleTap(boolean alarmRinging) {
        return alarmRinging;
    }
}
