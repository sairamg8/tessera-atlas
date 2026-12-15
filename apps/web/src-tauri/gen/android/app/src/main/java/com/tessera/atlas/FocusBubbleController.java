package com.tessera.atlas;

import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.hardware.display.DisplayManager;
import android.os.Build;
import android.os.Handler;
import android.provider.Settings;
import android.util.TypedValue;
import android.view.Display;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.WindowMetrics;
import android.widget.LinearLayout;
import android.widget.TextView;

final class FocusBubbleController {
    private final TesseraFocusService owner;
    private final Handler handler;
    private Context overlayContext;
    private WindowManager windowManager;
    private View bubbleView;
    private TextView bubbleTimeText;
    private View bubbleDot;
    private TextView bubbleDismissBtn;
    private WindowManager.LayoutParams bubbleParams;
    private Runnable bubbleTickRunnable;

    FocusBubbleController(TesseraFocusService owner, Handler handler) {
        this.owner = owner;
        this.handler = handler;
        this.overlayContext = owner;
    }

    Context resolveOverlayContext() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                DisplayManager dm = (DisplayManager) owner.getSystemService(Context.DISPLAY_SERVICE);
                Display display = dm != null ? dm.getDisplay(Display.DEFAULT_DISPLAY) : null;
                if (display != null) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        return owner.createWindowContext(
                            display,
                            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                            null
                        );
                    }
                    Context displayCtx = owner.createDisplayContext(display);
                    return displayCtx.createWindowContext(
                        WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                        null
                    );
                }
            } catch (Exception err) {
                android.util.Log.w("FocusBubbleController", "createWindowContext failed; falling back to service context", err);
            }
        }
        return owner;
    }

    void show() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(owner)) {
            android.util.Log.w("FocusBubbleController", "show(): Settings.canDrawOverlays returned false");
            return;
        }
        if (bubbleView != null) {
            android.util.Log.d("FocusBubbleController", "show(): bubbleView already present, updating text");
            updateTimerText();
            return;
        }

        overlayContext = resolveOverlayContext();
        windowManager = (WindowManager) overlayContext.getSystemService(Context.WINDOW_SERVICE);
        if (windowManager == null) {
            windowManager = (WindowManager) owner.getSystemService(Context.WINDOW_SERVICE);
        }
        if (windowManager == null) {
            android.util.Log.w("FocusBubbleController", "show(): WindowManager is null");
            return;
        }

        int layoutFlag = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            : WindowManager.LayoutParams.TYPE_PHONE;

        bubbleParams = new WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            layoutFlag,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT
        );
        bubbleParams.gravity = Gravity.TOP | Gravity.START;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            bubbleParams.setFitInsetsTypes(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            bubbleParams.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_NEVER;
        }
        android.content.SharedPreferences prefs = owner.getSharedPreferences(TesseraFocusService.BUBBLE_PREFS, Context.MODE_PRIVATE);
        bubbleParams.x = prefs.getInt("bubble_x", dp(16));
        bubbleParams.y = prefs.getInt("bubble_y", dp(96));

        LinearLayout container = new LinearLayout(overlayContext);
        container.setOrientation(LinearLayout.HORIZONTAL);
        container.setGravity(Gravity.CENTER_VERTICAL);
        container.setContentDescription("Tessera Atlas Focus Timer Bubble");
        int padH = dp(14);
        int padV = dp(9);
        container.setPadding(padH, padV, padH, padV);

        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor("#E6111827"));
        bg.setCornerRadius(dp(24));
        bg.setStroke(dp(1), Color.parseColor("#6638BDF8"));
        container.setBackground(bg);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            container.setElevation(dp(8));
        }

        bubbleDot = new View(overlayContext);
        LinearLayout.LayoutParams dotParams = new LinearLayout.LayoutParams(dp(8), dp(8));
        dotParams.setMarginEnd(dp(8));
        bubbleDot.setLayoutParams(dotParams);
        GradientDrawable dotBg = new GradientDrawable();
        dotBg.setShape(GradientDrawable.OVAL);
        dotBg.setColor(Color.parseColor("#38BDF8"));
        bubbleDot.setBackground(dotBg);

        bubbleTimeText = new TextView(overlayContext);
        bubbleTimeText.setTextColor(Color.WHITE);
        bubbleTimeText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        bubbleTimeText.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);

        bubbleDismissBtn = new TextView(overlayContext);
        bubbleDismissBtn.setText("✕");
        bubbleDismissBtn.setTextColor(Color.parseColor("#CBD5E1"));
        bubbleDismissBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        bubbleDismissBtn.setTypeface(Typeface.DEFAULT_BOLD);
        bubbleDismissBtn.setContentDescription("Dismiss Focus Bubble");
        LinearLayout.LayoutParams dismissParams = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        dismissParams.setMarginStart(dp(10));
        bubbleDismissBtn.setLayoutParams(dismissParams);
        bubbleDismissBtn.setPadding(dp(6), dp(2), dp(2), dp(2));
        bubbleDismissBtn.setOnClickListener(v -> owner.dismissBubbleAndStopIfCompleted());

        container.addView(bubbleDot);
        container.addView(bubbleTimeText);
        container.addView(bubbleDismissBtn);

        container.setOnTouchListener(new View.OnTouchListener() {
            private int initialX, initialY;
            private float initialTouchX, initialTouchY;
            private boolean moved = false;

            @Override
            public boolean onTouch(View v, MotionEvent event) {
                switch (event.getAction()) {
                    case MotionEvent.ACTION_DOWN:
                        initialX = bubbleParams.x;
                        initialY = bubbleParams.y;
                        initialTouchX = event.getRawX();
                        initialTouchY = event.getRawY();
                        moved = false;
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        int dx = (int) (event.getRawX() - initialTouchX);
                        int dy = (int) (event.getRawY() - initialTouchY);
                        if (Math.abs(dx) > 8 || Math.abs(dy) > 8) moved = true;
                        clampBubblePosition(initialX + dx, initialY + dy, v.getWidth(), v.getHeight());
                        if (windowManager != null && bubbleView != null) {
                            try {
                                windowManager.updateViewLayout(bubbleView, bubbleParams);
                            } catch (Exception ignored) {
                                hide();
                            }
                        }
                        return true;
                    case MotionEvent.ACTION_UP:
                        if (moved) {
                            owner.getSharedPreferences(TesseraFocusService.BUBBLE_PREFS, Context.MODE_PRIVATE)
                                .edit()
                                .putInt("bubble_x", bubbleParams.x)
                                .putInt("bubble_y", bubbleParams.y)
                                .apply();
                        } else {
                            v.performClick();
                            boolean shouldSilence = TesseraFocusService.alarmRinging
                                || (!owner.currentRunning && owner.currentRemainingSec == 0 && !owner.currentOvertime);
                            Intent launch = new Intent(owner, MainActivity.class);
                            if (shouldSilence) {
                                launch.putExtra(TesseraFocusService.EXTRA_FROM_NOTIFICATION, true);
                            }
                            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                            owner.startActivity(launch);
                            if (shouldSilence) {
                                owner.dismissBubbleAndStopIfCompleted();
                            } else {
                                hide();
                            }
                        }
                        return true;
                }
                return false;
            }
        });

        bubbleView = container;
        updateTimerText();
        container.measure(View.MeasureSpec.UNSPECIFIED, View.MeasureSpec.UNSPECIFIED);
        clampBubblePosition(bubbleParams.x, bubbleParams.y, container.getMeasuredWidth(), container.getMeasuredHeight());
        try {
            windowManager.addView(bubbleView, bubbleParams);
            startTicker();
            android.util.Log.d("FocusBubbleController", "show(): floating bubble added to WindowManager");
        } catch (Exception err) {
            android.util.Log.w("FocusBubbleController", "Failed to add floating bubble", err);
            stopTicker();
            bubbleView = null;
            bubbleTimeText = null;
            bubbleDot = null;
            bubbleDismissBtn = null;
        }
    }

    boolean isShowing() {
        return bubbleView != null && bubbleView.isAttachedToWindow();
    }

    private void clampBubblePosition(int desiredX, int desiredY, int viewWidth, int viewHeight) {
        if (bubbleParams == null) return;
        Context ctx = overlayContext != null ? overlayContext : owner;
        int availWidth = ctx.getResources().getDisplayMetrics().widthPixels;
        int availHeight = ctx.getResources().getDisplayMetrics().heightPixels;
        if (windowManager != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                WindowMetrics metrics = windowManager.getCurrentWindowMetrics();
                Rect bounds = metrics.getBounds();
                Insets insets = metrics.getWindowInsets().getInsetsIgnoringVisibility(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout()
                );
                availWidth = Math.max(1, bounds.width() - insets.left - insets.right);
                availHeight = Math.max(1, bounds.height() - insets.top - insets.bottom);
            } catch (Exception ignored) {
            }
        }
        int maxX = Math.max(0, availWidth - viewWidth);
        int maxY = Math.max(0, availHeight - viewHeight);
        bubbleParams.x = Math.max(0, Math.min(maxX, desiredX));
        bubbleParams.y = Math.max(0, Math.min(maxY, desiredY));
    }

    void onConfigurationChanged(Configuration newConfig) {
        if (windowManager != null && bubbleView != null && bubbleParams != null) {
            clampBubblePosition(bubbleParams.x, bubbleParams.y, bubbleView.getWidth(), bubbleView.getHeight());
            try {
                windowManager.updateViewLayout(bubbleView, bubbleParams);
            } catch (Exception ignored) {
                hide();
            }
        }
    }

    void startTicker() {
        stopTicker();
        bubbleTickRunnable = new Runnable() {
            @Override
            public void run() {
                if (bubbleView != null) {
                    updateTimerText();
                    handler.postDelayed(this, 1000);
                }
            }
        };
        handler.post(bubbleTickRunnable);
    }

    void stopTicker() {
        if (bubbleTickRunnable != null) {
            handler.removeCallbacks(bubbleTickRunnable);
            bubbleTickRunnable = null;
        }
    }

    void updateTimerText() {
        if (bubbleTimeText == null) return;
        long now = System.currentTimeMillis();
        boolean isCompleted = !owner.currentRunning && owner.currentRemainingSec == 0 && !owner.currentOvertime;
        boolean isPausedOvertime = !owner.currentRunning && owner.currentOvertime;
        if (bubbleDot != null && bubbleDot.getBackground() instanceof GradientDrawable) {
            String dotHex = isCompleted
                ? "#10B981"
                : owner.currentOvertime
                    ? "#F59E0B"
                    : !owner.currentRunning
                        ? "#94A3B8"
                        : "#38BDF8";
            ((GradientDrawable) bubbleDot.getBackground()).setColor(Color.parseColor(dotHex));
        }
        if (owner.currentRunning) {
            if (!owner.currentOvertime) {
                if (owner.currentEndsAtMs > now) {
                    long sec = (owner.currentEndsAtMs - now + 999) / 1000;
                    bubbleTimeText.setText(String.format("%02d:%02d", sec / 60, sec % 60));
                } else {
                    bubbleTimeText.setText("DONE!");
                }
            } else {
                long otSec = Math.max(0, (now - owner.currentEndsAtMs) / 1000);
                bubbleTimeText.setText(String.format("+%02d:%02d OT", otSec / 60, otSec % 60));
            }
        } else if (isCompleted) {
            bubbleTimeText.setText("DONE!");
        } else if (isPausedOvertime) {
            long otSec = Math.max(0, owner.currentOvertimeSec);
            bubbleTimeText.setText(String.format("⏸ +%02d:%02d OT", otSec / 60, otSec % 60));
        } else {
            bubbleTimeText.setText(String.format("%02d:%02d", owner.currentRemainingSec / 60, owner.currentRemainingSec % 60));
        }
    }

    void hide() {
        stopTicker();
        if (windowManager != null && bubbleView != null) {
            try {
                windowManager.removeView(bubbleView);
            } catch (Exception ignored) {
            }
            bubbleView = null;
            bubbleTimeText = null;
            bubbleDot = null;
            bubbleDismissBtn = null;
        }
    }

    private int dp(int value) {
        Context ctx = overlayContext != null ? overlayContext : owner;
        return (int) TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value,
            ctx.getResources().getDisplayMetrics()
        );
    }
}
