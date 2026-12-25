package __APP_ID__;

import android.content.Context;
import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * A tap on an icon shortcut or a home screen widget, handed to the page as one "action" event
 * (onAppAction in @mn/blocks/android), kept until the page listens. It carries only a name, such as
 * "photo"; the page decides what the names it knows do. Any app can send this intent, so an action
 * may open something but must never save, send or delete.
 */
@CapacitorPlugin(name = "AppActions")
public class AppActions extends Plugin {

    static final String DO = "do";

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
        action.put("name", name);
        notifyListeners("action", action, true);
    }
}
