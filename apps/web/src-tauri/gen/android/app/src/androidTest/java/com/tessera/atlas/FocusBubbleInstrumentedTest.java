package com.tessera.atlas;

import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.view.WindowManager;

import androidx.core.content.ContextCompat;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

@RunWith(AndroidJUnit4.class)
public class FocusBubbleInstrumentedTest {

    private static void waitUntil(long timeoutMs, Condition cond) throws InterruptedException {
        long deadline = SystemClock.uptimeMillis() + timeoutMs;
        while (SystemClock.uptimeMillis() < deadline) {
            if (cond.ok()) {
                return;
            }
            Thread.sleep(50);
        }
    }

    private interface Condition {
        boolean ok();
    }

    private static void startFocusServiceCompat(Context ctx, Intent intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ContextCompat.startForegroundService(ctx, intent);
        } else {
            ctx.startService(intent);
        }
    }

    @Test
    public void serviceLifecycleAndOverlayWindowContextWorkOnDevice() throws Exception {
        Context ctx = InstrumentationRegistry.getInstrumentation().getTargetContext();
        boolean canDraw = Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(ctx);

        try {
            TesseraFocusService.setFloatingBubbleEnabled(ctx, true);
            assertTrue(TesseraFocusService.isFloatingBubbleEnabled(ctx));

            long endsAt = System.currentTimeMillis() + 15 * 60_000L;
            Intent update = new Intent(ctx, TesseraFocusService.class);
            update.setAction(TesseraFocusService.ACTION_UPDATE);
            update.putExtra(TesseraFocusService.EXTRA_RUNNING, true);
            update.putExtra(TesseraFocusService.EXTRA_TITLE, "Instrumented Bubble Test");
            update.putExtra(TesseraFocusService.EXTRA_ENDS_AT, endsAt);
            update.putExtra(TesseraFocusService.EXTRA_REMAINING_SEC, 900);
            update.putExtra(TesseraFocusService.EXTRA_ALARM_DURATION_SEC, 30);
            update.putExtra(TesseraFocusService.EXTRA_ALARM_VOLUME, 85);
            update.putExtra(TesseraFocusService.EXTRA_ALARM_PRESET, "chime");
            update.putExtra(TesseraFocusService.EXTRA_OVERTIME_NUDGE, false);
            update.putExtra(TesseraFocusService.EXTRA_IS_OVERTIME, false);
            startFocusServiceCompat(ctx, update);

            waitUntil(3000, TesseraFocusService::isTimerActive);
            assertTrue("TesseraFocusService should become active", TesseraFocusService.isTimerActive());

            TesseraFocusService svc = TesseraFocusService.getActiveInstanceForTest();
            assertNotNull("TesseraFocusService active instance should be available", svc);
            FocusBubbleController controller = new FocusBubbleController(svc, new Handler(Looper.getMainLooper()));
            Context overlayCtx = controller.resolveOverlayContext();
            assertNotNull("Overlay context should resolve cleanly", overlayCtx);
            WindowManager wm = (WindowManager) overlayCtx.getSystemService(Context.WINDOW_SERVICE);
            assertNotNull("WindowManager should resolve from overlay context", wm);

            Intent show = new Intent(ctx, TesseraFocusService.class);
            show.setAction(TesseraFocusService.ACTION_SHOW_BUBBLE);
            show.putExtra(TesseraFocusService.EXTRA_STARTED_AS_FOREGROUND, true);
            startFocusServiceCompat(ctx, show);

            if (canDraw) {
                waitUntil(3000, TesseraFocusService::isBubbleShowing);
                assertTrue("Floating bubble should attach to WindowManager", TesseraFocusService.isBubbleShowing());
            } else {
                Thread.sleep(250);
                assertFalse("Floating bubble must not attach without overlay permission", TesseraFocusService.isBubbleShowing());
            }

            Intent hide = new Intent(ctx, TesseraFocusService.class);
            hide.setAction(TesseraFocusService.ACTION_HIDE_BUBBLE);
            ctx.startService(hide);

            waitUntil(3000, () -> !TesseraFocusService.isBubbleShowing());
            assertFalse("Floating bubble should detach on ACTION_HIDE_BUBBLE", TesseraFocusService.isBubbleShowing());
        } finally {
            Intent stop = new Intent(ctx, TesseraFocusService.class);
            stop.setAction(TesseraFocusService.ACTION_STOP);
            try {
                ctx.startService(stop);
            } catch (Exception ignored) {
            }
            waitUntil(2000, () -> !TesseraFocusService.isTimerActive());
            TesseraFocusService.setFloatingBubbleEnabled(ctx, true);
        }
    }
}
