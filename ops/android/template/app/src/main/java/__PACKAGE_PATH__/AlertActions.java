package __APP_ID__;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.RemoteInput;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * A button on an alert (@mn/blocks android kit). It posts the alert's action
 * token to the site's action path (pushRouter POST /action), which needs no signed-in session,
 * then updates the alert: a typed answer shows "Sent", any other button clears the alert.
 */
public class AlertActions extends BroadcastReceiver {

    static final String ACTION = "__APP_ID__.ALERT_ACTION";
    static final String EXTRA_ID = "app.alert.action";

    static Intent intent(Context context, String actionId, JSONObject alert) {
        // The data URI makes each alert's button its own PendingIntent, even when request codes collide.
        return new Intent(context, AlertActions.class)
            .setAction(ACTION + "." + actionId)
            .setData(Uri.parse("alert://" + Uri.encode(alert.optString("tag")) + "/" + Uri.encode(actionId)))
            .putExtra(EXTRA_ID, actionId)
            .putExtra(AlertService.EXTRA_ALERT, alert.toString());
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        JSONObject alert;
        try {
            alert = new JSONObject(intent.getStringExtra(AlertService.EXTRA_ALERT));
        } catch (Exception e) {
            return;
        }
        String actionId = intent.getStringExtra(EXTRA_ID);
        if (actionId == null) return;
        JSONObject action = find(alert, actionId);
        if (action == null) return;
        boolean input = action.optBoolean("input", false);
        String text = "";
        if (input) {
            Bundle typed = RemoteInput.getResultsFromIntent(intent);
            CharSequence value = typed == null ? null : typed.getCharSequence(AlertService.INPUT_KEY);
            text = value == null ? "" : value.toString().trim();
            if (text.isEmpty()) return;
            // Stops Android's spinner at once; the result replaces it.
            AlertService.show(context, alert, "Sending…", false);
        }
        PendingResult pending = goAsync();
        String finalText = text;
        new Thread(() -> {
            try {
                String error = post(context, alert.optString("token"), actionId, finalText);
                if (error == null) {
                    if (input) AlertService.show(context, alert, "Sent", false);
                    else NotificationManagerCompat.from(context).cancel(AlertService.id(alert));
                } else {
                    // The buttons stay, so it can be tried again.
                    AlertService.show(context, alert, action.optString("label", "That") + " didn't work: " + error, true);
                }
            } finally {
                pending.finish();
            }
        }).start();
    }

    private static JSONObject find(JSONObject alert, String id) {
        JSONArray list = alert.optJSONArray("actions");
        if (list == null) return null;
        for (int i = 0; i < list.length(); i++) {
            JSONObject a = list.optJSONObject(i);
            if (a != null && id.equals(a.optString("id"))) return a;
        }
        return null;
    }

    /** Null when the server did it, else the reason to show. */
    private static String post(Context context, String token, String action, String text) {
        String server = AlertStore.get(context, "server");
        String path = AlertStore.get(context, "actionPath");
        if (server == null || path == null) return "open the app once, then try again.";
        HttpURLConnection http = null;
        try {
            JSONObject body = new JSONObject().put("token", token).put("action", action);
            if (!text.isEmpty()) body.put("text", text);
            http = (HttpURLConnection) new URL(server + path).openConnection();
            http.setRequestMethod("POST");
            // Android gives an alert's button about 10 seconds.
            http.setConnectTimeout(3000);
            http.setReadTimeout(6000);
            http.setDoOutput(true);
            http.setRequestProperty("Content-Type", "application/json");
            try (OutputStream out = http.getOutputStream()) {
                out.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            int status = http.getResponseCode();
            // 409: an earlier try got through (its answer was lost), so it was done.
            if (status < 400 || status == 409) return null;
            try (InputStream in = http.getErrorStream()) {
                String answer = in == null ? "" : new String(in.readAllBytes(), StandardCharsets.UTF_8);
                String message = new JSONObject(answer).optString("error");
                return message.isEmpty() ? "the server answered " + status + "." : message;
            } catch (Exception e) {
                return "the server answered " + status + ".";
            }
        } catch (java.net.SocketTimeoutException e) {
            return "the server is slow to answer. Check in the app before trying again.";
        } catch (Exception e) {
            return "no connection.";
        } finally {
            if (http != null) http.disconnect();
        }
    }
}
