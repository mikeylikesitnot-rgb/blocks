package __APP_ID__;

import android.content.Context;
import android.util.Base64;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.SecureRandom;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * What the app keeps for alerts (@mn/blocks android kit): the phone's own key,
 * the site's address, the action path, this phone's id on the server and the app's notification
 * types. It lives in the no-backup folder, so the key never goes into a phone backup.
 */
final class AlertStore {

    private AlertStore() {}

    private static File file(Context context) {
        return new File(context.getNoBackupFilesDir(), "app-alerts.json");
    }

    static synchronized JSONObject read(Context context) {
        try {
            return new JSONObject(new String(Files.readAllBytes(file(context).toPath()), StandardCharsets.UTF_8));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    static synchronized void write(Context context, JSONObject value) {
        File target = file(context);
        File temp = new File(target.getPath() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(temp)) {
            out.write(value.toString().getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            return;
        }
        // Renaming replaces the old file in one step, so a crash never leaves half a key.
        temp.renameTo(target);
    }

    static synchronized void put(Context context, String name, Object value) {
        JSONObject all = read(context);
        try {
            if (value == null) all.remove(name);
            else all.put(name, value);
        } catch (Exception ignored) {}
        write(context, all);
    }

    static String get(Context context, String name) {
        String value = read(context).optString(name, "");
        return value.isEmpty() ? null : value;
    }

    static JSONArray channels(Context context) {
        JSONArray list = read(context).optJSONArray("channels");
        return list == null ? new JSONArray() : list;
    }

    /** The phone's AES-256 key (base64), made the first time it is needed. */
    static synchronized String key(Context context) {
        String key = get(context, "key");
        if (key != null) return key;
        byte[] raw = new byte[32];
        new SecureRandom().nextBytes(raw);
        key = Base64.encodeToString(raw, Base64.NO_WRAP);
        put(context, "key", key);
        return key;
    }
}
