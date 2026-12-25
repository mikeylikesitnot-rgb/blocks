package __APP_ID__;

import android.content.Context;
import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.UUID;

/**
 * A tap on an icon shortcut or a home screen widget, handed to the page as one "action" event
 * (onAppAction in @mn/blocks/android), kept until the page says it acted on it (done). It carries only a name, such as
 * "photo"; the page decides what the names it knows do. Any app can send this intent, so an action
 * may open something but must never save, send or delete. While the app is locked it waits (AppLock).
 */
@CapacitorPlugin(name = "AppActions")
public class AppActions extends Plugin {

    static final String DO = "do";
    private static final Object LOCK = new Object();
    /** The last tap the page has not acted on. */
    private static JSObject pending;

    /** The intent for one action. A widget gives each PendingIntent its own request code: Android tells them apart by that, not by the name. */
    static Intent intent(Context context, String name) {
        return new Intent(context, MainActivity.class)
            .setAction(context.getPackageName() + ".DO")
            .putExtra(DO, name)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    }

    /** MainActivity calls this with every intent; anything but an action is ignored. */
    void received(Intent intent) {
        if (intent == null || !(getContext().getPackageName() + ".DO").equals(intent.getAction())) return;
        String name = intent.getStringExtra(DO);
        if (name == null || !name.matches("[a-z][a-z0-9-]{0,31}")) return;
        JSObject action = new JSObject();
        action.put("id", UUID.randomUUID().toString());
        action.put("name", name);
        synchronized (LOCK) { pending = action; }
        AppLock.whenOpen(() -> notifyListeners("action", action));
    }

    /** {action: {id, name}} still waiting, if any: the tap that started the app comes this way. */
    @PluginMethod
    public void take(PluginCall call) {
        AppLock.whenOpen(() -> {
            JSObject out = new JSObject();
            synchronized (LOCK) { if (pending != null) out.put("action", pending); }
            call.resolve(out);
        });
    }

    @PluginMethod
    public void done(PluginCall call) {
        String id = call.getString("id", "");
        synchronized (LOCK) { if (pending != null && id.equals(pending.getString("id"))) pending = null; }
        call.resolve();
    }
}
