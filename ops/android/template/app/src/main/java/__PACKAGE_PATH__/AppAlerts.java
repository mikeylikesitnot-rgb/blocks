package __APP_ID__;

import android.Manifest;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The page's side of alerts (@mn/blocks/android: enableAlerts, PhoneAlerts). Is this phone set up,
 * switch it on (asking Android's permission once) or off, the app's notification types, and which
 * alert was tapped.
 */
@CapacitorPlugin(name = "AppAlerts", permissions = @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications"))
public class AppAlerts extends Plugin {

    @Override
    public void load() {
        // Buttons on an alert post here when the app itself is closed.
        Uri server = Uri.parse(getBridge().getConfig().getServerUrl());
        AlertStore.put(getContext(), "server", server.getScheme() + "://" + server.getAuthority());
        AlertService.channels(getContext());
    }

    private boolean firebase() {
        return !FirebaseApp.getApps(getContext()).isEmpty();
    }

    private boolean allowed() {
        if (!NotificationManagerCompat.from(getContext()).areNotificationsEnabled()) return false;
        return Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED;
    }

    private String blocked() {
        return "Notifications are off for this app. Turn them on in Android's Settings, Apps, " + getContext().getApplicationInfo().loadLabel(getContext().getPackageManager()) + ".";
    }

    /** available: this build has Firebase; allowed: Android lets the app show alerts; device: this phone's id on the server. */
    @PluginMethod
    public void status(PluginCall call) {
        JSObject out = new JSObject();
        out.put("available", firebase());
        out.put("allowed", allowed());
        out.put("device", AlertStore.get(getContext(), "device"));
        out.put("user", AlertStore.get(getContext(), "user"));
        out.put("tokenChanged", AlertStore.get(getContext(), "tokenChanged") != null);
        call.resolve(out);
    }

    /** Asks Android's permission (only when prompt is true), then answers with the Firebase token and the phone's key. */
    @PluginMethod
    public void enable(PluginCall call) {
        if (!firebase()) {
            call.reject("Alerts aren't set up in this copy of the app yet.", "unavailable");
            return;
        }
        if (!allowed()) {
            if (Build.VERSION.SDK_INT >= 33 && call.getBoolean("prompt", false) && getPermissionState("notifications") != PermissionState.GRANTED) {
                requestPermissionForAlias("notifications", call, "permissionAnswered");
                return;
            }
            call.reject(blocked(), "blocked");
            return;
        }
        token(call);
    }

    @PermissionCallback
    private void permissionAnswered(PluginCall call) {
        if (!allowed()) {
            call.reject(blocked(), "blocked");
            return;
        }
        token(call);
    }

    private void token(PluginCall call) {
        FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
            if (!task.isSuccessful() || task.getResult() == null) {
                call.reject("Google's push service didn't answer. Check the connection and try again.");
                return;
            }
            JSObject out = new JSObject();
            out.put("token", task.getResult());
            out.put("key", AlertStore.key(getContext()));
            out.put("name", Build.MANUFACTURER + " " + Build.MODEL);
            call.resolve(out);
        });
    }

    /** The app's notification types: [{id, name, description}]. Each gets its own sound in Android's settings. */
    @PluginMethod
    public void setChannels(PluginCall call) {
        JSArray list = call.getArray("channels", new JSArray());
        JSONArray clean = new JSONArray();
        for (int i = 0; i < list.length(); i++) {
            JSONObject c = list.optJSONObject(i);
            if (c != null && c.optString("id").matches("[a-z0-9_-]{1,40}")) clean.put(c);
        }
        AlertStore.put(getContext(), "channels", clean);
        AlertService.channels(getContext());
        call.resolve();
    }

    /** Opens Android's notification settings for the app, where each type has its own sound. */
    @PluginMethod
    public void openSettings(PluginCall call) {
        AlertService.channels(getContext());
        Intent intent = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName())
            : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName()));
        try {
            getActivity().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Android's notification settings didn't open. Open Settings, Apps, then this app's Notifications.");
        }
    }

    /** Remembers this phone's id on the server, who it is for and where buttons post (id null: switched off). */
    @PluginMethod
    public void saveDevice(PluginCall call) {
        String id = call.getString("id");
        String path = call.getString("actionPath");
        AlertStore.put(getContext(), "device", id);
        AlertStore.put(getContext(), "user", id == null ? null : call.getString("user"));
        // Only a path on the site itself: the token never goes to another server.
        AlertStore.put(getContext(), "actionPath", id == null || path == null || !path.startsWith("/") || path.startsWith("//") ? null : path);
        AlertStore.put(getContext(), "tokenChanged", null);
        if (id == null) NotificationManagerCompat.from(getContext()).cancelAll();
        call.resolve();
    }

    /** Called by MainActivity when an alert was tapped; the page opens what it is about. */
    void opened(Intent intent) {
        String raw = intent == null ? null : intent.getStringExtra(AlertService.EXTRA_ALERT);
        if (raw == null) return;
        // Once only: reopening from Recents, or after Android restarted the app, brings the same intent back.
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        getActivity().setIntent(new Intent(intent).replaceExtras((android.os.Bundle) null));
        try {
            JSONObject alert = new JSONObject(raw);
            JSObject out = new JSObject();
            out.put("tag", alert.optString("tag"));
            out.put("channel", alert.optString("channel"));
            JSONObject target = alert.optJSONObject("open");
            out.put("open", target == null ? new JSObject() : JSObject.fromJSONObject(target));
            // Kept until the page listens, for when the tap started the app.
            notifyListeners("open", out, true);
        } catch (Exception ignored) {}
    }
}
