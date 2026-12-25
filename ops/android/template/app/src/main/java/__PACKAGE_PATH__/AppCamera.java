package __APP_ID__;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.provider.MediaStore;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.RandomAccessFile;
import java.util.Arrays;
import java.util.Comparator;
import java.util.UUID;

/**
 * One photo from the phone's camera app, without a file input (takePhoto in @mn/blocks/android). A
 * web view opens a file input only on a tap inside the page, so a shortcut or widget needs this.
 * The photo stays in the app's cache until the page says it has it (done): a phone short of memory
 * may close the app while the camera is open, and the page then finds it again (left).
 */
@CapacitorPlugin(name = "AppCamera")
public class AppCamera extends Plugin {

    static final int MAX_CHUNK = 1024 * 1024;
    static final long KEEP_MS = 24L * 60 * 60 * 1000;

    /** One camera at a time: Capacitor remembers only a plugin's last call, so a second one would get the first one's photo. */
    private boolean busy;
    /** The photo the camera is writing now. */
    private String current;

    private File folder() {
        return new File(new File(getContext().getCacheDir(), "camera"), "shots");
    }

    /** {photo: {key, size} | null}: null when the camera was closed without a photo. */
    @PluginMethod
    public void take(PluginCall call) {
        synchronized (this) {
            if (busy) { call.reject("The camera is already opening.", "busy"); return; }
            busy = true;
        }
        // Behind the app lock the camera waits until the app is open.
        AppLock.whenOpen(() -> open(call));
    }

    private void open(PluginCall call) {
        Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
        File folder = folder();
        if (intent.resolveActivity(getContext().getPackageManager()) == null || (!folder.exists() && !folder.mkdirs())) {
            free();
            call.reject("This phone has no camera app.", "none");
            return;
        }
        String key = UUID.randomUUID().toString();
        Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", new File(folder, key));
        intent.putExtra(MediaStore.EXTRA_OUTPUT, uri);
        intent.setClipData(ClipData.newRawUri("", uri));
        intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        call.getData().put("key", key);
        synchronized (this) { current = key; }
        try {
            startActivityForResult(call, intent, "taken");
        } catch (RuntimeException e) {
            free();
            call.reject("The camera didn't open.", "failed");
        }
    }

    private synchronized void free() {
        busy = false;
        current = null;
    }

    @ActivityCallback
    private void taken(PluginCall call, ActivityResult result) {
        free();
        if (call == null) return;
        File file = file(call.getString("key"));
        JSObject out = new JSObject();
        if (file != null && result.getResultCode() == Activity.RESULT_OK && file.length() > 0) {
            out.put("photo", photo(file));
        } else {
            if (file != null) file.delete();
            out.put("photo", JSObject.NULL);
        }
        call.resolve(out);
    }

    /** {photos: [{key, size, takenAt}]}: the last day's photos the page never had, oldest first; older ones go. */
    @PluginMethod
    public void left(PluginCall call) {
        String writing;
        synchronized (this) { writing = current; }
        JSArray photos = new JSArray();
        File[] all = folder().listFiles();
        if (all != null) {
            Arrays.sort(all, Comparator.comparingLong(File::lastModified));
            for (File f : all) {
                if (f.getName().equals(writing)) continue;
                if (f.length() == 0 || System.currentTimeMillis() - f.lastModified() > KEEP_MS) f.delete();
                else photos.put(photo(f));
            }
        }
        JSObject out = new JSObject();
        out.put("photos", photos);
        call.resolve(out);
    }

    /** {data}: up to length bytes of a photo from offset, in base64. */
    @PluginMethod
    public void read(PluginCall call) {
        File file = file(call.getString("key"));
        long offset = Math.max(0, call.getInt("offset", 0));
        int length = Math.min(MAX_CHUNK, Math.max(1, call.getInt("length", MAX_CHUNK)));
        if (file == null || !file.isFile()) { call.reject("That photo is gone.", "gone"); return; }
        try (RandomAccessFile in = new RandomAccessFile(file, "r")) {
            in.seek(Math.min(offset, in.length()));
            byte[] bytes = new byte[(int) Math.min(length, in.length() - in.getFilePointer())];
            in.readFully(bytes);
            JSObject out = new JSObject();
            out.put("data", Base64.encodeToString(bytes, Base64.NO_WRAP));
            call.resolve(out);
        } catch (Exception e) {
            call.reject("Couldn't read the photo.", "failed");
        }
    }

    /** The page has the photo: this copy goes. */
    @PluginMethod
    public void done(PluginCall call) {
        File file = file(call.getString("key"));
        if (file != null) file.delete();
        call.resolve();
    }

    /** Only names this class made: never a path from the page. */
    private File file(String key) {
        return key != null && key.matches("[0-9a-f-]{36}") ? new File(folder(), key) : null;
    }

    private static JSObject photo(File f) {
        JSObject p = new JSObject();
        p.put("key", f.getName());
        p.put("size", f.length());
        p.put("takenAt", f.lastModified());
        return p;
    }
}
