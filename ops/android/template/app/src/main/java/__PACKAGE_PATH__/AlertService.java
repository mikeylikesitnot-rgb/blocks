package __APP_ID__;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.util.Base64;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.RemoteInput;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Receives the site's alerts from Firebase and shows them with their buttons (@mn/blocks android
 * kit). Firebase only ever carries ciphertext: the alert is opened here with
 * the phone's own key (@mn/blocks/server/push seals it with AES-256-GCM).
 *
 * <p>An alert is {tag, channel, title, text, subtext, open, actions: [{id, label, input}], token}.
 */
public class AlertService extends FirebaseMessagingService {

    static final String DEFAULT_CHANNEL = "default";
    static final String EXTRA_ALERT = "app.alert";
    static final String INPUT_KEY = "input";

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        String sealed = message.getData().get("p");
        // Switched off, or signed out, on this phone: nothing shows, even if the server still sends.
        if (sealed == null || AlertStore.get(this, "device") == null) return;
        JSONObject alert = open(this, sealed);
        // Not ours to read (a key from before the app's data was cleared): show nothing.
        if (alert == null) return;
        show(this, alert, null, true);
    }

    @Override
    public void onNewToken(@NonNull String token) {
        // The page sends the new token to the server the next time it opens (refreshAlerts).
        AlertStore.put(this, "tokenChanged", "1");
    }

    /** The alert, or null when this phone's key cannot open it. */
    static JSONObject open(Context context, String sealed) {
        try {
            byte[] raw = Base64.decode(sealed, Base64.DEFAULT);
            byte[] key = Base64.decode(AlertStore.key(context), Base64.DEFAULT);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, raw, 0, 12));
            byte[] plain = cipher.doFinal(Arrays.copyOfRange(raw, 12, raw.length));
            return new JSONObject(new String(plain, StandardCharsets.UTF_8));
        } catch (Exception e) {
            return null;
        }
    }

    static int id(JSONObject alert) {
        return alert.optString("tag").hashCode();
    }

    /** The app's notification types (the page sends them with setChannels), plus "Alerts" for any other. */
    static void channels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel fallback = new NotificationChannel(DEFAULT_CHANNEL, "Alerts", NotificationManager.IMPORTANCE_HIGH);
        manager.createNotificationChannel(fallback);
        JSONArray list = AlertStore.channels(context);
        for (int i = 0; i < list.length(); i++) {
            JSONObject c = list.optJSONObject(i);
            if (c == null || c.optString("id").isEmpty()) continue;
            NotificationChannel channel = new NotificationChannel(c.optString("id"), c.optString("name", c.optString("id")), NotificationManager.IMPORTANCE_HIGH);
            if (!c.optString("description").isEmpty()) channel.setDescription(c.optString("description"));
            manager.createNotificationChannel(channel);
        }
    }

    /** The alert's notification type when the app declared it, else "Alerts". */
    static String channel(Context context, JSONObject alert) {
        String wanted = alert.optString("channel");
        JSONArray list = AlertStore.channels(context);
        for (int i = 0; i < list.length(); i++) {
            JSONObject c = list.optJSONObject(i);
            if (c != null && wanted.equals(c.optString("id"))) return wanted;
        }
        return DEFAULT_CHANNEL;
    }

    /**
     * Shows (or updates) one alert. status replaces the text after a button ("Sent", "Not sent: …");
     * actions false leaves the buttons off.
     */
    static void show(Context context, JSONObject alert, String status, boolean actions) {
        channels(context);
        int id = id(alert);
        String text = alert.optString("text");

        Intent open = new Intent(context, MainActivity.class)
            .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(EXTRA_ALERT, alert.toString());
        PendingIntent tap = PendingIntent.getActivity(context, id, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        NotificationCompat.Builder n = new NotificationCompat.Builder(context, channel(context, alert))
            .setSmallIcon(R.drawable.ic_stat_alert)
            .setContentTitle(alert.optString("title"))
            .setContentText(status != null ? status : text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(status != null ? status : text))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(tap)
            .setAutoCancel(true)
            .setOnlyAlertOnce(status != null);
        if (!alert.optString("subtext").isEmpty()) n.setSubText(alert.optString("subtext"));
        // Only the final "Sent" goes away by itself; "Sending…" stays until the answer replaces it.
        if ("Sent".equals(status)) n.setTimeoutAfter(5000);

        JSONArray list = alert.optJSONArray("actions");
        if (actions && list != null) {
            // Android shows at most three buttons on an alert.
            for (int i = 0; i < Math.min(list.length(), 3); i++) {
                JSONObject a = list.optJSONObject(i);
                if (a == null || a.optString("id").isEmpty()) continue;
                boolean input = a.optBoolean("input", false);
                // Mutable only for a typed answer: Android writes it into the intent. It names our own receiver.
                int flags = PendingIntent.FLAG_UPDATE_CURRENT
                    // A typed answer needs a mutable intent (Android fills the text in); FLAG_MUTABLE exists from 12.
                    | (input ? (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0) : PendingIntent.FLAG_IMMUTABLE);
                PendingIntent pending = PendingIntent.getBroadcast(context, id * 4 + i, AlertActions.intent(context, a.optString("id"), alert), flags);
                NotificationCompat.Action.Builder b = new NotificationCompat.Action.Builder(0, a.optString("label", a.optString("id")), pending);
                if (input) {
                    b.addRemoteInput(new RemoteInput.Builder(INPUT_KEY).setLabel(a.optString("placeholder", a.optString("label"))).build())
                        .setAllowGeneratedReplies(false)
                        .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY);
                }
                n.addAction(b.build());
            }
        }
        try {
            NotificationManagerCompat.from(context).notify(id, n.build());
        } catch (SecurityException e) {
            // Notifications were turned off for the app in Android's settings.
        }
    }
}
