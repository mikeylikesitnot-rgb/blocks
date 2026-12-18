package __APP_ID__;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ProviderInfo;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.RandomAccessFile;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.UUID;

/**
 * Photos, files or text another app shares with this one (onShared in @mn/blocks/android). Each
 * share is copied into the app's cache within the limits below and handed to the page as one
 * "shared" event, kept until the page asks for it. Only content:// links from other apps are read:
 * a file:// link, or one pointing into this app's own files, could hand the page this app's
 * private data.
 */
@CapacitorPlugin(name = "AppShare")
public class AppShare extends Plugin {

    static final int MAX_FILES = 10;
    static final long MAX_BYTES = 25L * 1024 * 1024;
    static final int MAX_TEXT = 100000;

    private static final Object LOCK = new Object();
    private static JSObject pending;
    private static boolean wiped;
    static final int MAX_CHUNK = 1024 * 1024;

    @Override
    public void load() {
        // Once per process: copies left by an earlier run go. Not on a recreated activity, which
        // could be in the middle of copying a share.
        synchronized (LOCK) {
            if (!wiped) {
                wiped = true;
                if (pending == null) wipe(new File(getContext().getCacheDir(), "shared"));
            }
        }
    }

    /** MainActivity calls this with every intent; anything but a share is ignored. */
    void received(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) return;
        final Context context = getContext().getApplicationContext();
        final ArrayList<Uri> uris = streams(intent);
        CharSequence rawText = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        final String text = rawText == null ? "" : clip(rawText.toString(), MAX_TEXT);
        final String subject = clip(intent.getStringExtra(Intent.EXTRA_SUBJECT), 500);
        new Thread(() -> {
            JSObject share = copy(context, uris, text, subject);
            synchronized (LOCK) {
                // A newer share replaces one the page never took: the older copies go.
                if (pending != null) wipe(new File(new File(context.getCacheDir(), "shared"), pending.getString("id")));
                pending = share;
            }
            notifyListeners("shared", share, true);
        }).start();
    }

    @SuppressWarnings("deprecation")
    private static ArrayList<Uri> streams(Intent intent) {
        ArrayList<Uri> out = new ArrayList<>();
        if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
            ArrayList<Uri> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) for (Uri u : list) if (u != null) out.add(u);
        } else {
            Uri u = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) out.add(u);
        }
        return out;
    }

    private static JSObject copy(Context context, ArrayList<Uri> uris, String text, String subject) {
        String id = UUID.randomUUID().toString();
        File dir = new File(new File(context.getCacheDir(), "shared"), id);
        JSArray files = new JSArray();
        int left = 0;
        long used = 0;
        for (Uri uri : uris) {
            if (files.length() >= MAX_FILES || !readable(context, uri)) { left++; continue; }
            String[] meta = meta(context, uri);
            File out = new File(dir, String.valueOf(files.length()));
            long size = save(context.getContentResolver(), uri, out, MAX_BYTES - used);
            if (size < 0) { out.delete(); left++; continue; }
            used += size;
            JSObject f = new JSObject();
            f.put("key", id + "/" + (files.length()));
            f.put("name", meta[0]);
            f.put("type", meta[1]);
            f.put("size", size);
            files.put(f);
        }
        JSObject share = new JSObject();
        share.put("id", id);
        share.put("text", text);
        share.put("subject", subject);
        share.put("files", files);
        share.put("left", left);
        return share;
    }

    /** content:// from another app only. */
    private static boolean readable(Context context, Uri uri) {
        if (uri == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme()) || uri.getAuthority() == null) return false;
        ProviderInfo p = context.getPackageManager().resolveContentProvider(uri.getAuthority(), 0);
        return p == null || !context.getPackageName().equals(p.packageName);
    }

    /** {name, type}: the name without folders or control characters, at most 120 characters. */
    private static String[] meta(Context context, Uri uri) {
        String name = null;
        try (Cursor c = context.getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) name = c.getString(0);
        } catch (Exception ignored) {
            // some apps share without a name
        }
        String type = context.getContentResolver().getType(uri);
        return new String[] { cleanName(name), type == null ? "application/octet-stream" : type };
    }

    static String cleanName(String name) {
        // \\p{Cf}: invisible format characters, e.g. right-to-left marks that make "x.exe" look like "x.pdf".
        String n = name == null ? "" : name.replaceAll("[\\\\/\\p{Cntrl}\\p{Cf}]", "").replaceAll("^\\.+", "").trim();
        if (n.length() > 120) {
            int dot = n.lastIndexOf('.');
            String ext = dot > 0 && n.length() - dot <= 10 ? n.substring(dot) : "";
            int cut = 120 - ext.length();
            if (Character.isLowSurrogate(n.charAt(cut))) cut--;
            n = n.substring(0, cut) + ext;
        }
        return n.isEmpty() ? "shared-file" : n;
    }

    /** Bytes copied, or -1 when unreadable or over the budget (nothing is kept then). */
    private static long save(ContentResolver resolver, Uri uri, File out, long budget) {
        out.getParentFile().mkdirs();
        long total = 0;
        try (InputStream in = resolver.openInputStream(uri); OutputStream o = new FileOutputStream(out)) {
            if (in == null) return -1;
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) {
                total += n;
                if (total > budget) return -1;
                o.write(buf, 0, n);
            }
        } catch (Exception e) {
            return -1;
        }
        return total;
    }

    private static String clip(String s, int max) {
        if (s == null) return "";
        return s.length() > max ? s.substring(0, max) : s;
    }

    private static void wipe(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) wipe(k);
        f.delete();
    }

    /** The share waiting for the page, if any (one that started the app comes this way). */
    @PluginMethod
    public void take(PluginCall call) {
        JSObject out = new JSObject();
        synchronized (LOCK) {
            if (pending != null) out.put("share", pending);
        }
        call.resolve(out);
    }

    /** A piece of one shared file, base64: key from the share's files, offset, length (at most 1 MB). */
    @PluginMethod
    public void read(PluginCall call) {
        String key = call.getString("key", "");
        if (!key.matches("[0-9a-f-]{36}/[0-9]{1,2}")) { call.reject("Unknown shared file."); return; }
        File f = new File(new File(getContext().getCacheDir(), "shared"), key);
        if (!f.isFile()) { call.reject("That shared file is gone."); return; }
        long offset = Math.max(0, call.getData().optLong("offset", 0));
        int length = Math.max(0, Math.min(MAX_CHUNK, call.getData().optInt("length", MAX_CHUNK)));
        try (RandomAccessFile in = new RandomAccessFile(f, "r")) {
            byte[] bytes = new byte[(int) Math.max(0, Math.min(length, in.length() - offset))];
            in.seek(offset);
            int read = 0;
            while (read < bytes.length) {
                int n = in.read(bytes, read, bytes.length - read);
                if (n < 0) break;
                read += n;
            }
            JSObject out = new JSObject();
            out.put("data", Base64.encodeToString(bytes, 0, read, Base64.NO_WRAP));
            call.resolve(out);
        } catch (Exception e) {
            call.reject("That shared file couldn't be read.");
        }
    }

    /** The page has the share: its copies are deleted. */
    @PluginMethod
    public void done(PluginCall call) {
        String id = call.getString("id", "");
        if (!id.matches("[0-9a-f-]{36}")) { call.resolve(); return; }
        synchronized (LOCK) {
            if (pending != null && id.equals(pending.getString("id"))) pending = null;
        }
        wipe(new File(new File(getContext().getCacheDir(), "shared"), id));
        call.resolve();
    }
}
