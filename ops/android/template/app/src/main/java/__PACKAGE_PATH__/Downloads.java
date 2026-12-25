package __APP_ID__;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.URLUtil;
import android.webkit.WebView;
import android.widget.Toast;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.Set;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import org.json.JSONObject;

/**
 * Saves what the site downloads into the phone's Downloads folder (@mn/blocks android kit).
 *
 * <p>Files come from the site's own server: Android's DownloadManager fetches
 * them with the signed-in session cookie and shows the usual notification,
 * which opens the file in an Android app. Files the page makes itself (a .zip, an export)
 * are blob: links, which only the page can
 * read, so the page hands their bytes over as a web message. Only the site's
 * own origin can send one: content shown in frames cannot reach it.
 */
final class Downloads implements DownloadListener, WebViewCompat.WebMessageListener {

    /** The page sees the message port as window.AppDownloads (@mn/blocks/android uses it). */
    static final String BRIDGE_NAME = "AppDownloads";

    private final Activity activity;
    /** The app's own sites, e.g. https://app.example.com: the only servers files come from. */
    private final Set<String> origins;
    private final WebView webView;

    Downloads(Activity activity, WebView webView, Set<String> origins) {
        this.activity = activity;
        this.origins = origins;
        this.webView = webView;
    }

    @Override
    public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimeType, long contentLength) {
        String name = URLUtil.guessFileName(url, contentDisposition, mimeType);
        if (url.startsWith("blob:")) {
            readBlob(url, name, mimeType);
            return;
        }
        // The session cookie goes with the request, so only a file of the site that is showing, and only the app's own sites.
        String page = String.valueOf(webView.getUrl());
        boolean ours = false;
        for (String origin : origins) ours |= url.startsWith(origin + "/") && page.startsWith(origin + "/");
        if (!ours) {
            toast("This file can't be downloaded in the app.");
            return;
        }
        try {
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
            String cookies = CookieManager.getInstance().getCookie(url);
            if (cookies != null) request.addRequestHeader("Cookie", cookies);
            request.addRequestHeader("User-Agent", userAgent);
            request.setMimeType(mimeType);
            request.setTitle(name);
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            } else {
                // Android 8-9 (Fire tablets): the public folder needs a storage permission; the app's
                // own folder doesn't, and the download notification still opens the file.
                request.setDestinationInExternalFilesDir(activity, Environment.DIRECTORY_DOWNLOADS, name);
            }
            DownloadManager manager = (DownloadManager) activity.getSystemService(Context.DOWNLOAD_SERVICE);
            manager.enqueue(request);
            toast("Downloading " + name);
        } catch (RuntimeException e) {
            toast("The download could not start: " + e.getMessage());
        }
    }

    /** Asks the page for a blob's bytes; they come back through save(). */
    private void readBlob(String url, String name, String mimeType) {
        String script = "(async () => {"
            + "try {"
            + "const blob = await (await fetch(" + quote(url) + ")).blob();"
            + "const reader = new FileReader();"
            + "reader.onload = () => " + BRIDGE_NAME + ".postMessage(JSON.stringify({name: " + quote(name)
            + ", type: " + quote(mimeType) + ", data: String(reader.result).split(',')[1] || ''}));"
            + "reader.readAsDataURL(blob);"
            + "} catch (e) { " + BRIDGE_NAME + ".postMessage(JSON.stringify({error: String(e)})); }"
            + "})();";
        activity.runOnUiThread(() -> webView.evaluateJavascript(script, null));
    }

    /** A message from the page: {name, type, data} with base64 bytes, or {error}. */
    @Override
    public void onPostMessage(WebView view, WebMessageCompat message, Uri sourceOrigin, boolean isMainFrame, JavaScriptReplyProxy replyProxy) {
        if (!isMainFrame || message.getData() == null) return;
        try {
            JSONObject body = new JSONObject(message.getData());
            if (body.has("error")) {
                toast("The download failed: " + body.optString("error"));
                return;
            }
            save(body.optString("name"), body.optString("type"), body.optString("data"));
        } catch (Exception e) {
            toast("The download failed: " + e.getMessage());
        }
    }

    private void save(String name, String mimeType, String base64) {
        String safeName = name == null || name.isEmpty() ? "download" : name.replaceAll("[\\\\/:*?\"<>|]", "_");
        try {
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                values.put(MediaStore.Downloads.MIME_TYPE, mimeType == null || mimeType.isEmpty() ? "application/octet-stream" : mimeType);
                ContentResolver resolver = activity.getContentResolver();
                Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) throw new IllegalStateException("no Downloads folder");
                try (OutputStream out = resolver.openOutputStream(uri)) {
                    if (out == null) throw new IllegalStateException("Downloads folder is read-only");
                    out.write(bytes);
                }
            } else {
                // Android 8-9: the app's own folder (no storage permission), listed in Downloads.
                File folder = activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                if (folder == null || (!folder.exists() && !folder.mkdirs())) throw new IllegalStateException("no Downloads folder");
                File file = new File(folder, safeName);
                try (OutputStream out = new FileOutputStream(file)) {
                    out.write(bytes);
                }
                DownloadManager manager = (DownloadManager) activity.getSystemService(Context.DOWNLOAD_SERVICE);
                String type = mimeType == null || mimeType.isEmpty() ? "application/octet-stream" : mimeType;
                manager.addCompletedDownload(safeName, safeName, true, type, file.getAbsolutePath(), bytes.length, true);
            }
            toast("Saved " + safeName + " to Downloads");
        } catch (Exception e) {
            toast("Could not save " + safeName + ": " + e.getMessage());
        }
    }

    private void toast(String message) {
        activity.runOnUiThread(() -> Toast.makeText(activity, message, Toast.LENGTH_LONG).show());
    }

    /** A JavaScript string literal for a value. */
    private static String quote(String value) {
        String text = value == null ? "" : value;
        return "'" + text.replace("\\", "\\\\").replace("'", "\\'").replace("\n", "\\n").replace("\r", "") + "'";
    }
}
