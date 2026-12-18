package __APP_ID__;

import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.BridgeActivity;
import java.util.Collections;

/**
 * __APP_NAME__ for Android, made by @mn/blocks (ops/android-app.mjs). Capacitor shows the live
 * site; this adds what a web view leaves out: downloads (Downloads) and the camera in the file
 * picker (FilePicker). App-specific native code goes in this folder; the kit never rewrites it.
 */
public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        WebView webView = getBridge().getWebView();
        Uri server = Uri.parse(getBridge().getConfig().getServerUrl());
        String origin = server.getScheme() + "://" + server.getAuthority();
        Downloads downloads = new Downloads(this, webView, origin);
        webView.setDownloadListener(downloads);
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            // Only the site's own origin may hand over files, never a frame inside it.
            WebViewCompat.addWebMessageListener(webView, Downloads.BRIDGE_NAME, Collections.singleton(origin), downloads);
        }
        // A file input offers the camera next to Files and Photos.
        webView.setWebChromeClient(new FilePicker(this, getBridge()));
    }
}
