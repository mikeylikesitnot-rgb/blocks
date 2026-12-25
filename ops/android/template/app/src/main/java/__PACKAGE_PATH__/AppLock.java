package __APP_ID__;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;

/**
 * A lock on this app with the phone's own fingerprint, face or PIN (AppLockSwitch in
 * @mn/blocks/android). Off until someone switches it on, for this phone only. When on, the app is
 * covered when it starts and after 5 minutes away, and Android's recent apps shows no picture of it.
 * It keeps out someone holding an unlocked phone; it is not the sign-in, which the server checks.
 */
@CapacitorPlugin(name = "AppLock")
public class AppLock extends Plugin {

    static final long AWAY_MS = 5 * 60 * 1000;
    private static final int HOW = BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL;

    // One activity per process (singleTask). Static, so a recreated activity stays open or locked as it was.
    private static boolean open;
    private static boolean on;
    private static long leftAt;
    private static final ArrayList<Runnable> waiting = new ArrayList<>();
    private View cover;
    /** While covered, Back leaves the app: the page behind it must not hear it. */
    private OnBackPressedCallback back;
    private boolean asking;
    private long closedAt;

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences("app_lock", Context.MODE_PRIVATE);
    }

    private boolean available() {
        return BiometricManager.from(getContext()).canAuthenticate(HOW) == BiometricManager.BIOMETRIC_SUCCESS;
    }

    /** Runs now, or once the app is unlocked. */
    static void whenOpen(Runnable then) {
        new Handler(Looper.getMainLooper()).post(() -> {
            if (!on || open) then.run(); else waiting.add(then);
        });
    }

    @Override
    public void load() {
        on = prefs().getBoolean("on", false);
        // The phone's screen lock was taken off, which needs its PIN: there is nothing left to ask for.
        if (on && !available()) save(false);
        secure();
    }

    @Override
    protected void handleOnStart() {
        super.handleOnStart();
        if (!on) return;
        // The screen lock went while the app was running: asking could only fail, and the cover would stay for good.
        if (!available()) {
            save(false);
            secure();
            unlock();
            return;
        }
        if (open && leftAt > 0 && SystemClock.elapsedRealtime() - leftAt > AWAY_MS) open = false;
        leftAt = 0;
        if (!open) cover();
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        // Not straight after it was closed: on some phones closing it is itself a resume, and it would never go away.
        if (on && !open && !asking && SystemClock.elapsedRealtime() - closedAt > 1500) ask(null);
    }

    @Override
    protected void handleOnStop() {
        super.handleOnStop();
        leftAt = SystemClock.elapsedRealtime();
    }

    /** {available, on}: available is false on a phone with no screen lock. */
    @PluginMethod
    public void status(PluginCall call) {
        JSObject out = new JSObject();
        out.put("available", available());
        out.put("on", on);
        call.resolve(out);
    }

    /** Switches it on or off, after asking for the fingerprint, face or PIN either way. */
    @PluginMethod
    public void set(PluginCall call) {
        boolean want = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> {
            if (want == on) { status(call); return; }
            if (!available()) { call.reject("Set a screen lock in the phone's settings first.", "unavailable"); return; }
            if (asking) { call.reject("Finish unlocking first.", "cancelled"); return; }
            ask(ok -> {
                if (!ok) { call.reject("Not changed.", "cancelled"); return; }
                save(want);
                secure();
                unlock();
                status(call);
            });
        });
    }

    private interface Answer { void is(boolean ok); }

    private void ask(Answer then) {
        asking = true;
        AppCompatActivity activity = getActivity();
        BiometricPrompt prompt = new BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), new BiometricPrompt.AuthenticationCallback() {
            @Override
            public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                asking = false;
                if (then != null) then.is(true); else unlock();
            }

            // Closed, or too many tries: the cover stays, with its Unlock button.
            @Override
            public void onAuthenticationError(int code, CharSequence message) {
                asking = false;
                closedAt = SystemClock.elapsedRealtime();
                if (then != null) then.is(false);
            }
        });
        String name = getContext().getString(R.string.app_name);
        prompt.authenticate(new BiometricPrompt.PromptInfo.Builder()
            .setTitle(then == null ? "Unlock " + name : name)
            .setAllowedAuthenticators(HOW)
            .setConfirmationRequired(false)
            .build());
    }

    private void unlock() {
        open = true;
        if (cover != null) {
            ((ViewGroup) cover.getParent()).removeView(cover);
            cover = null;
            back.remove();
            getBridge().getWebView().setVisibility(View.VISIBLE);
        }
        ArrayList<Runnable> now = new ArrayList<>(waiting);
        waiting.clear();
        for (Runnable r : now) r.run();
    }

    private void save(boolean next) {
        on = next;
        prefs().edit().putBoolean("on", next).apply();
    }

    /** No picture of the app in recent apps, and no screenshots, while the lock is on. */
    private void secure() {
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        });
    }

    private void cover() {
        // Hidden as well as covered, so a screen reader or keyboard can't reach the page either.
        getBridge().getWebView().setVisibility(View.INVISIBLE);
        if (cover != null) return;
        Context c = getActivity();
        boolean dark = (c.getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK) == android.content.res.Configuration.UI_MODE_NIGHT_YES;
        LinearLayout box = new LinearLayout(c);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setClickable(true);
        box.setBackgroundColor(Color.parseColor(dark ? "#0c0c0e" : "#fafaf9"));
        TextView title = new TextView(c);
        title.setText(getContext().getString(R.string.app_name) + " is locked");
        title.setTextColor(Color.parseColor(dark ? "#ffffff" : "#0c0a09"));
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 22);
        title.setGravity(Gravity.CENTER);
        Button button = new Button(c);
        button.setText("Unlock");
        button.setAllCaps(false);
        button.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        button.setOnClickListener((v) -> { if (!asking) ask(null); });
        LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        at.topMargin = Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, 20, c.getResources().getDisplayMetrics()));
        box.addView(title);
        box.addView(button, at);
        cover = box;
        back = new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() { getActivity().moveTaskToBack(true); }
        };
        getActivity().getOnBackPressedDispatcher().addCallback(back);
        getActivity().addContentView(box, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }
}
