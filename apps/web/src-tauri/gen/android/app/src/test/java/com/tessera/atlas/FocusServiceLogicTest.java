package com.tessera.atlas;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class FocusServiceLogicTest {

    // --- Item 1 invariants ---

    @Test
    public void dismissAlarmOnlyDispatchesWhenAlarmIsActuallyRinging() {
        assertFalse(FocusServiceLogic.shouldDispatchDismissAlarm(false));
        assertTrue(FocusServiceLogic.shouldDispatchDismissAlarm(true));
    }

    @Test
    public void dismissAlarmDoesNotCancelActiveFutureCountdownAlarm() {
        long now = 1_700_000_000_000L;
        assertFalse(
            FocusServiceLogic.shouldCancelCompletionAlarmOnDismiss(
                true,
                true,
                false,
                now + 60_000L,
                now
            )
        );

        // Should cancel when inactive, paused, overtime, or expired
        assertTrue(FocusServiceLogic.shouldCancelCompletionAlarmOnDismiss(false, true, false, now + 60_000L, now));
        assertTrue(FocusServiceLogic.shouldCancelCompletionAlarmOnDismiss(true, false, false, now + 60_000L, now));
        assertTrue(FocusServiceLogic.shouldCancelCompletionAlarmOnDismiss(true, true, true, now + 60_000L, now));
        assertTrue(FocusServiceLogic.shouldCancelCompletionAlarmOnDismiss(true, true, false, now, now));
    }

    @Test
    public void actionUpdateStopsCompletionAlarmButNeverKillsPreviewAlarm() {
        assertTrue(FocusServiceLogic.shouldStopCompletionAlarmOnUpdate(true, true, false, true));
        assertTrue(FocusServiceLogic.shouldStopCompletionAlarmOnUpdate(true, true, false, false));
        assertTrue(FocusServiceLogic.shouldStopCompletionAlarmOnUpdate(true, false, false, true));

        assertFalse(FocusServiceLogic.shouldStopCompletionAlarmOnUpdate(true, true, true, false));
        assertFalse(FocusServiceLogic.shouldStopCompletionAlarmOnUpdate(true, false, false, false));
        assertFalse(FocusServiceLogic.shouldStopCompletionAlarmOnUpdate(false, true, false, true));
    }

    // --- Item 2 invariants ---

    @Test
    public void showBubbleOnStopRespectsSuppressionFlagAndRequiresActiveOrPersistedAndEnabled() {
        assertFalse(FocusServiceLogic.shouldShowBubbleOnStop(true, true, true));
        assertFalse(FocusServiceLogic.shouldShowBubbleOnStop(false, false, true));
        assertFalse(FocusServiceLogic.shouldShowBubbleOnStop(false, true, false));
        assertTrue(FocusServiceLogic.shouldShowBubbleOnStop(false, true, true));
    }

    // --- Item 3 invariants ---

    @Test
    public void staleAlarmFiredPreservesPausedAndOvertimeServiceInsteadOfStopping() {
        long now = 1_700_000_000_000L;

        assertEquals(
            FocusServiceLogic.AlarmFiredOutcome.STOP_INACTIVE,
            FocusServiceLogic.resolveAlarmFiredOutcome(false, false, false, now - 1000L, now)
        );
        // Paused countdown
        assertEquals(
            FocusServiceLogic.AlarmFiredOutcome.KEEP_FOREGROUND_NO_ALARM,
            FocusServiceLogic.resolveAlarmFiredOutcome(true, false, false, now + 300_000L, now)
        );
        // Target-reached waiting state
        assertEquals(
            FocusServiceLogic.AlarmFiredOutcome.KEEP_FOREGROUND_NO_ALARM,
            FocusServiceLogic.resolveAlarmFiredOutcome(true, false, false, now - 5_000L, now)
        );
        // Active overtime
        assertEquals(
            FocusServiceLogic.AlarmFiredOutcome.KEEP_FOREGROUND_NO_ALARM,
            FocusServiceLogic.resolveAlarmFiredOutcome(true, true, true, now - 5_000L, now)
        );
        // Paused overtime
        assertEquals(
            FocusServiceLogic.AlarmFiredOutcome.KEEP_FOREGROUND_NO_ALARM,
            FocusServiceLogic.resolveAlarmFiredOutcome(true, false, true, now - 5_000L, now)
        );
        // Active countdown rescheduled if future > 1s
        assertEquals(
            FocusServiceLogic.AlarmFiredOutcome.RESCHEDULE_FUTURE_ALARM,
            FocusServiceLogic.resolveAlarmFiredOutcome(true, true, false, now + 10_000L, now)
        );
        // Active countdown triggers completion if within 1s / past
        assertEquals(
            FocusServiceLogic.AlarmFiredOutcome.TRIGGER_COMPLETION,
            FocusServiceLogic.resolveAlarmFiredOutcome(true, true, false, now + 500L, now)
        );
    }

    @Test
    public void staleOvertimeNudgePreservesActivePausedOrCountdownService() {
        assertEquals(
            FocusServiceLogic.OvertimeNudgeOutcome.STOP_INACTIVE,
            FocusServiceLogic.resolveOvertimeNudgeOutcome(false, false, false, false)
        );
        assertEquals(
            FocusServiceLogic.OvertimeNudgeOutcome.KEEP_FOREGROUND_NO_NUDGE,
            FocusServiceLogic.resolveOvertimeNudgeOutcome(true, false, true, true)
        );
        assertEquals(
            FocusServiceLogic.OvertimeNudgeOutcome.KEEP_FOREGROUND_NO_NUDGE,
            FocusServiceLogic.resolveOvertimeNudgeOutcome(true, true, false, true)
        );
        assertEquals(
            FocusServiceLogic.OvertimeNudgeOutcome.KEEP_FOREGROUND_NO_NUDGE,
            FocusServiceLogic.resolveOvertimeNudgeOutcome(true, true, true, false)
        );
        assertEquals(
            FocusServiceLogic.OvertimeNudgeOutcome.TRIGGER_OVERTIME_NUDGE,
            FocusServiceLogic.resolveOvertimeNudgeOutcome(true, true, true, true)
        );
    }

    @Test
    public void restoreTimerStateTreatsExtrasAsFallbacksWithoutOverwritingPersistedValues() {
        assertEquals(
            "Task B",
            FocusServiceLogic.resolveFallbackString("Task B", "Stale Task A", "Deep Focus")
        );
        assertEquals(
            "Stale Task A",
            FocusServiceLogic.resolveFallbackString(null, "Stale Task A", "Deep Focus")
        );
        assertEquals(
            "Stale Task A",
            FocusServiceLogic.resolveFallbackString("   ", "Stale Task A", "Deep Focus")
        );
        assertEquals(
            "Deep Focus",
            FocusServiceLogic.resolveFallbackString(null, "  ", "Deep Focus")
        );
    }

    @Test
    public void persistedTimerEnablesBubbleRecoveryAndForegroundPromotion() {
        assertFalse(FocusServiceLogic.hasActiveOrPersistedTimer(false, false));
        assertTrue(FocusServiceLogic.hasActiveOrPersistedTimer(true, false));
        assertTrue(FocusServiceLogic.hasActiveOrPersistedTimer(false, true));

        assertTrue(FocusServiceLogic.shouldStartForegroundOnShowBubble(false, false));
        assertTrue(FocusServiceLogic.shouldStartForegroundOnShowBubble(true, true));
        assertFalse(FocusServiceLogic.shouldStartForegroundOnShowBubble(false, true));
    }

    // --- Item 11 invariants ---

    @Test
    public void expiredCountdownDetectionNeverConfusesOvertimeOrPausedTimers() {
        long now = 1_700_000_000_000L;
        assertTrue(FocusServiceLogic.isExpiredCountdownTimer(true, true, false, now - 10_000L, now));
        assertTrue(FocusServiceLogic.isExpiredCountdownTimer(true, true, false, now, now));

        // Active future countdown, active overtime, paused countdown, inactive, or zero endsAt
        assertFalse(FocusServiceLogic.isExpiredCountdownTimer(true, true, false, now + 10_000L, now));
        assertFalse(FocusServiceLogic.isExpiredCountdownTimer(true, true, true, now - 10_000L, now));
        assertFalse(FocusServiceLogic.isExpiredCountdownTimer(true, false, false, now - 10_000L, now));
        assertFalse(FocusServiceLogic.isExpiredCountdownTimer(false, true, false, now - 10_000L, now));
        assertFalse(FocusServiceLogic.isExpiredCountdownTimer(true, true, false, 0L, now));

        // Grace window for ringing completion alarm on expired sticky restore
        assertTrue(FocusServiceLogic.shouldRingCompletionOnExpiredRestore(now - 30_000L, now));
        assertFalse(FocusServiceLogic.shouldRingCompletionOnExpiredRestore(now - 300_000L, now));

        // Bubble tap stops alarm whenever ringing (including overtime nudge)
        assertTrue(FocusServiceLogic.shouldStopAlarmOnBubbleTap(true));
        assertFalse(FocusServiceLogic.shouldStopAlarmOnBubbleTap(false));
    }
}
