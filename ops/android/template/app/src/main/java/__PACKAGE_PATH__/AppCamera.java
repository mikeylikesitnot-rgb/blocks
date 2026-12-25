package __APP_ID__;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.provider.MediaStore;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.RandomAccessFile;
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

    private File folder() {
        return new File(new File(getContext().getCacheDir(), "camera"), "shots");
    }

    /** {photo: {key, size} | null}: null when the camera was closed without a photo. */
    @PluginMethod
    public void take(PluginCall call) {
        // Behind the app lock the camera waits until the app is open.
        AppLock.whenOpen(() -> open(call));
    }

    private void open(PluginCall call) {
        Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
        File folder = folder();
        if (intent.resolveActivity(getContext().getPackageManager()) == null || (!folder.exists() && !folder.mkdirs())) {
            call.reject("This phone has no camera app.", "none");
            return;
        }
        String key = UUID.randomUUID().toString();
        Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", new File(folder, key));
        intent.putExtra(MediaStore.EXTRA_OUTPUT, uri);
        intent.setClipData(ClipData.newRawUri("", uri));
        intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        call.getData().put("key", key);
        try {
            startActivityForResult(call, intent, "taken");
        } catch (RuntimeException e) {
            call.reject("The camera didn't open.", "failed");
        }
    }

    @ActivityCallback
    private void taken(PluginCall call, ActivityResult result) {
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

    /** The newest photo the page never had, from the last day; older ones go. */
    @PluginMethod
    public void left(PluginCall call) {
        File newest = null;
        File[] all = folder().listFiles();
        if (all != null) for (File f : all) {
            if (f.length() == 0 || System.currentTimeMillis() - f.lastModified() > KEEP_MS) f.delete();
            else if (newest == null || f.lastModified() > newest.lastModified()) newest = f;
        }
        JSObject out = new JSObject();
        out.put("photo", newest == null ? JSObject.NULL : photo(newest));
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
