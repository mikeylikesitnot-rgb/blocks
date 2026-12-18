package __APP_ID__;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.provider.MediaStore;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.FileProvider;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebChromeClient;
import java.io.File;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * A file input on the site: one Android picker with the camera next to
 * Files and Photos (@mn/blocks android kit). Capacitor's own picker would
 * offer only files for an input that accepts any file.
 *
 * <p>The camera runs in the phone's camera app, which needs no camera
 * permission from the app; the photo comes back through the file provider.
 */
final class FilePicker extends BridgeWebChromeClient {

    private final AppCompatActivity activity;
    private final ActivityResultLauncher<Intent> launcher;
    private ValueCallback<Uri[]> pending;
    private File photo;

    FilePicker(AppCompatActivity activity, Bridge bridge) {
        super(bridge);
        this.activity = activity;
        // Registered while the activity is being created, as Android requires.
        this.launcher = activity.registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result ->
            finish(result.getResultCode(), result.getData())
        );
    }

    @Override
    public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> callback, WebChromeClient.FileChooserParams params) {
        if (pending != null) pending.onReceiveValue(null);
        pending = callback;
        photo = null;
        Intent files = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
        if (params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) {
            files.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        }
        Intent chooser = Intent.createChooser(files, "Attach");
        Intent camera = cameraIntent();
        if (camera != null) chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[] { camera });
        try {
            launcher.launch(chooser);
        } catch (RuntimeException e) {
            finish(Activity.RESULT_CANCELED, null);
        }
        return true;
    }

    /** A camera-app intent that saves into the app's cache, or null without a camera app. */
    private Intent cameraIntent() {
        Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
        if (intent.resolveActivity(activity.getPackageManager()) == null) return null;
        File folder = new File(activity.getCacheDir(), "camera");
        if (!folder.exists() && !folder.mkdirs()) return null;
        String stamp = new SimpleDateFormat("yyyy-MM-dd HH.mm.ss", Locale.US).format(new Date());
        photo = new File(folder, "Photo " + stamp + ".jpg");
        Uri uri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".fileprovider", photo);
        intent.putExtra(MediaStore.EXTRA_OUTPUT, uri);
        // The grant travels with ClipData when the intent sits inside a chooser.
        intent.setClipData(ClipData.newRawUri("", uri));
        intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        return intent;
    }

    /** Files picked, a photo taken, or null when the picker was closed. */
    private void finish(int resultCode, Intent data) {
        ValueCallback<Uri[]> callback = pending;
        pending = null;
        if (callback == null) return;
        Uri[] uris = null;
        if (resultCode == Activity.RESULT_OK) {
            if (data != null && data.getClipData() != null && data.getData() == null && !isCameraResult(data)) {
                ClipData clip = data.getClipData();
                uris = new Uri[clip.getItemCount()];
                for (int i = 0; i < clip.getItemCount(); i++) uris[i] = clip.getItemAt(i).getUri();
            } else if (data != null && data.getData() != null) {
                uris = new Uri[] { data.getData() };
            } else if (photo != null && photo.length() > 0) {
                uris = new Uri[] { FileProvider.getUriForFile(activity, activity.getPackageName() + ".fileprovider", photo) };
            }
        }
        callback.onReceiveValue(uris);
    }

    /** The camera app returns the ClipData we gave it; that is not a list of picked files. */
    private boolean isCameraResult(Intent data) {
        if (photo == null || data.getClipData() == null || data.getClipData().getItemCount() != 1) return false;
        Uri uri = data.getClipData().getItemAt(0).getUri();
        return uri != null && uri.getLastPathSegment() != null && uri.getLastPathSegment().endsWith(photo.getName());
    }
}
