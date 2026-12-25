package __APP_ID__;

import android.app.Activity;
import android.net.Uri;
import android.os.CancellationSignal;
import android.webkit.WebView;
import androidx.core.content.ContextCompat;
import androidx.credentials.ClearCredentialStateRequest;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.ClearCredentialException;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.google.android.libraries.identity.googleid.GetGoogleIdOption;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Android's own Google account picker for the page (startAppGoogleSignIn in @mn/blocks/android).
 * capacitor.config.json says which Google client each site signs in with:
 *   "plugins": { "AppGoogle": { "clients": { "https://app.example.com": "….apps.googleusercontent.com" } } }
 * The browser itself says which site a message came from, and a page can't name a client. So one site
 * of the app can never get a sign-in meant for another. With no clients there is no window.AppGoogle,
 * and the page signs in through Chrome.
 */
final class AppGoogle implements WebViewCompat.WebMessageListener {

    static final String BRIDGE_NAME = "AppGoogle";

    private final Activity activity;
    private final CredentialManager manager;
    private final Map<String, String> clients;
    private boolean asking;

    private AppGoogle(Activity activity, Map<String, String> clients) {
        this.activity = activity;
        this.clients = clients;
        this.manager = CredentialManager.create(activity);
    }

    static void attach(Activity activity, WebView webView, JSONObject config) {
        Map<String, String> clients = new HashMap<>();
        if (config != null) {
            for (Iterator<String> it = config.keys(); it.hasNext(); ) {
                String origin = it.next();
                String client = config.optString(origin);
                if (!client.isEmpty()) clients.put(origin, client);
            }
        }
        if (clients.isEmpty() || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        WebViewCompat.addWebMessageListener(webView, BRIDGE_NAME, clients.keySet(), new AppGoogle(activity, clients));
    }

    /** {id, nonce, auto} asks for an account; {id, clear: true} forgets which one was used. Answers {id, credential} or {id, error}. */
    @Override
    public void onPostMessage(WebView view, WebMessageCompat message, Uri sourceOrigin, boolean isMainFrame, JavaScriptReplyProxy reply) {
        String client = clients.get(sourceOrigin.toString());
        if (!isMainFrame || client == null || message.getData() == null) return;
        JSONObject ask;
        try {
            ask = new JSONObject(message.getData());
        } catch (JSONException e) {
            return;
        }
        String id = ask.optString("id");
        if (ask.optBoolean("clear")) {
            clear(id, reply);
            return;
        }
        String nonce = ask.optString("nonce");
        if (nonce.isEmpty() || asking) {
            answer(reply, id, "error", nonce.isEmpty() ? "unavailable" : "busy");
            return;
        }
        asking = true;
        if (ask.optBoolean("auto")) known(client, nonce, id, reply); else pick(client, nonce, id, reply);
    }

    /** An account that signed in to this app before, without a tap when there is only one. */
    private void known(String client, String nonce, String id, JavaScriptReplyProxy reply) {
        GetGoogleIdOption option = new GetGoogleIdOption.Builder()
            .setServerClientId(client).setNonce(nonce).setFilterByAuthorizedAccounts(true).setAutoSelectEnabled(true).build();
        ask(new GetCredentialRequest.Builder().addCredentialOption(option).build(), id, reply, () -> pick(client, nonce, id, reply));
    }

    /** Every Google account on the phone, and "add another". */
    private void pick(String client, String nonce, String id, JavaScriptReplyProxy reply) {
        GetSignInWithGoogleOption option = new GetSignInWithGoogleOption.Builder(client).setNonce(nonce).build();
        ask(new GetCredentialRequest.Builder().addCredentialOption(option).build(), id, reply, null);
    }

    private void ask(GetCredentialRequest request, String id, JavaScriptReplyProxy reply, Runnable otherwise) {
        manager.getCredentialAsync(activity, request, new CancellationSignal(), ContextCompat.getMainExecutor(activity),
            new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                @Override
                public void onResult(GetCredentialResponse result) {
                    asking = false;
                    Credential c = result.getCredential();
                    if (c instanceof CustomCredential && GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(c.getType())) {
                        answer(reply, id, "credential", GoogleIdTokenCredential.createFrom(c.getData()).getIdToken());
                    } else {
                        answer(reply, id, "error", "unavailable");
                    }
                }

                @Override
                public void onError(GetCredentialException e) {
                    // Google also says "cancelled" ([16]) when the app isn't registered with it: that is not the person's doing.
                    boolean closed = e instanceof GetCredentialCancellationException && !String.valueOf(e.getMessage()).contains("[16]");
                    if (!closed && otherwise != null) {
                        otherwise.run();
                        return;
                    }
                    asking = false;
                    answer(reply, id, "error", closed ? "cancelled" : "unavailable");
                }
            });
    }

    private void clear(String id, JavaScriptReplyProxy reply) {
        manager.clearCredentialStateAsync(new ClearCredentialStateRequest(), new CancellationSignal(), ContextCompat.getMainExecutor(activity),
            new CredentialManagerCallback<Void, ClearCredentialException>() {
                @Override
                public void onResult(Void done) {
                    answer(reply, id, "cleared", "yes");
                }

                @Override
                public void onError(ClearCredentialException e) {
                    answer(reply, id, "error", "unavailable");
                }
            });
    }

    /** Goes to the page that asked. If it was left meanwhile, nobody gets it. */
    private void answer(JavaScriptReplyProxy reply, String id, String key, String value) {
        try {
            reply.postMessage(new JSONObject().put("id", id).put(key, value).toString());
        } catch (JSONException | RuntimeException e) {
            // The page is gone.
        }
    }
}
