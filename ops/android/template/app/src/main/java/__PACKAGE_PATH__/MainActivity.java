package __APP_ID__;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.util.HashSet;
import java.util.Set;

/**
 * __APP_NAME__ for Android, made by @mn/blocks (ops/android-app.mjs). Capacitor shows the live
 * site; this adds what a web view leaves out: downloads (Downloads), the camera in the file
 * picker (FilePicker) and by itself (AppCamera), alerts with buttons (AppAlerts, AlertService), what
 * other apps share with this one (AppShare), shortcut and widget taps (AppActions) and a lock
 * (AppLock). Google sign-in comes back as __APP_ID__://login (the App plugin's
 * appUrlOpen; @mn/blocks/android's initAppSignIn). App-specific native code goes in this folder; the kit never rewrites it.
 */
public class MainActivity extends BridgeActivity {

    /** Capacitor calls onNewIntent while the activity is being made; onCreate hands that intent on itself. */
    private boolean created;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(AppAlerts.class);
        registerPlugin(AppShare.class);
        registerPlugin(AppActions.class);
        registerPlugin(AppCamera.class);
        registerPlugin(AppLock.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        WebView webView = getBridge().getWebView();
        Uri server = Uri.parse(getBridge().getConfig().getServerUrl());
        // The app's own site, and any other the config keeps inside the app (server.allowNavigation).
        Set<String> origins = new HashSet<>();
        origins.add(server.getScheme() + "://" + server.getAuthority());
        String[] others = getBridge().getConfig().getAllowNavigation();
        if (others != null) {
            for (String host : others) if (host.matches("[a-z0-9.-]+")) origins.add("https://" + host);
        }
        Downloads downloads = new Downloads(this, webView, origins);
        webView.setDownloadListener(downloads);
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            // Only the app's own sites may hand over files, never a frame inside it.
            WebViewCompat.addWebMessageListener(webView, Downloads.BRIDGE_NAME, origins, downloads);
        }
        // Capacitor's own routes hand the app's files to a page, or fetch any address for it. No page of ours needs them.
        getBridge().setWebViewClient(new BridgeWebViewClient(getBridge()) {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String path = request.getUrl().getPath();
                if (path != null && path.startsWith("/_capacitor_")) {
                    return new WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", null, new ByteArrayInputStream(new byte[0]));
                }
                return super.shouldInterceptRequest(view, request);
            }
        });
        AppGoogle.attach(this, webView, getBridge().getConfig().getPluginConfiguration("AppGoogle").getObject("clients"));
        // A file input offers the camera next to Files and Photos.
        webView.setWebChromeClient(new FilePicker(this, getBridge()));
        created = true;
        // A restored activity (Android closed it meanwhile) was not opened by a tap.
        if (savedInstanceState == null) {
            alertTapped(getIntent());
            shared(getIntent());
            action(getIntent());
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (!created) return;
        alertTapped(intent);
        shared(intent);
        action(intent);
    }

    @Override
    public void onPause() {
        super.onPause();
        // The web view keeps cookies in memory for about 30 seconds; a phone that kills the app
        // in that time would lose a sign-in made just before.
        CookieManager.getInstance().flush();
    }

    /** Something shared with the app (onShared in @mn/blocks/android listens). */
    private void shared(Intent intent) {
        // Reopened from Recents, Android hands the old share in again: it was already taken.
        if (intent == null || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        if (getBridge() == null || getBridge().getPlugin("AppShare") == null) return;
        ((AppShare) getBridge().getPlugin("AppShare").getInstance()).received(intent);
    }

    /** An icon shortcut or a widget (onAppAction in @mn/blocks/android listens). */
    private void action(Intent intent) {
        if (intent == null || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        if (getBridge() == null || getBridge().getPlugin("AppActions") == null) return;
        ((AppActions) getBridge().getPlugin("AppActions").getInstance()).received(intent);
    }

    /** A tapped alert opens what it is about (onAlertOpened in @mn/blocks/android listens). */
    private void alertTapped(Intent intent) {
        if (getBridge() == null || getBridge().getPlugin("AppAlerts") == null) return;
        ((AppAlerts) getBridge().getPlugin("AppAlerts").getInstance()).opened(intent);
    }
}
