package il.natur.matzpen;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.JavascriptInterface;

import org.json.JSONObject;

/** JavaScript bridge: window.AndroidBridge in the web app. */
public class Bridge {
    static final String PREFS = "matzpen";
    private final Activity activity;

    Bridge(Activity activity) { this.activity = activity; }

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    @JavascriptInterface
    public String getConfig() {
        SharedPreferences p = prefs(activity);
        String url = p.getString("url", null), token = p.getString("token", null);
        if (url == null || token == null) return "null";
        try {
            return new JSONObject().put("url", url).put("token", token).toString();
        } catch (Exception e) {
            return "null";
        }
    }

    @JavascriptInterface
    public void saveConfig(String url, String token) {
        prefs(activity).edit().putString("url", url).putString("token", token).apply();
        TasksWidget.refreshAll(activity);
    }

    @JavascriptInterface
    public void refreshWidget() { TasksWidget.refreshAll(activity); }

    @JavascriptInterface
    public int appVersion() { return BuildConfig.VERSION_CODE; }

    @JavascriptInterface
    public void checkUpdate() { activity.runOnUiThread(() -> UpdateChecker.check(activity, true)); }
}
