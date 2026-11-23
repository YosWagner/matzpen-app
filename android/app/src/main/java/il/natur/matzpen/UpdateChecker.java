package il.natur.matzpen;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** Checks GitHub Releases for a newer APK and offers to download it. */
public class UpdateChecker {
    private static final long INTERVAL = 12L * 60 * 60 * 1000;

    static void check(Activity a, boolean manual) {
        SharedPreferences p = Bridge.prefs(a);
        long now = System.currentTimeMillis();
        if (!manual && now - p.getLong("lastUpdateCheck", 0) < INTERVAL) return;
        p.edit().putLong("lastUpdateCheck", now).apply();
        if (manual) Toast.makeText(a, "בודק עדכונים…", Toast.LENGTH_SHORT).show();

        new Thread(() -> {
            try {
                JSONObject rel = new JSONObject(get(BuildConfig.RELEASES_API));
                String tag = rel.optString("tag_name", "v0");
                int latest = Integer.parseInt(tag.replaceAll("[^0-9]", "").isEmpty() ? "0" : tag.replaceAll("[^0-9]", ""));
                String apk = null;
                JSONArray assets = rel.optJSONArray("assets");
                if (assets != null) for (int i = 0; i < assets.length(); i++) {
                    JSONObject as = assets.getJSONObject(i);
                    if (as.optString("name").endsWith(".apk")) apk = as.optString("browser_download_url");
                }
                final String url = apk;
                final String notes = rel.optString("body", "");
                if (latest > BuildConfig.VERSION_CODE && url != null) {
                    a.runOnUiThread(() -> {
                        if (a.isFinishing()) return;
                        new AlertDialog.Builder(a)
                                .setTitle("יש גרסה חדשה של מצפן")
                                .setMessage("גרסה " + latest + " זמינה (מותקנת: " + BuildConfig.VERSION_CODE + ").\n\n"
                                        + (notes.isEmpty() ? "" : notes + "\n\n")
                                        + "הקובץ יורד בדפדפן. אחרי ההורדה פתח אותו כדי להתקין. המשימות שלך נשמרות.")
                                .setPositiveButton("הורד עכשיו", (d, w) -> a.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))))
                                .setNegativeButton("אחר כך", null)
                                .show();
                    });
                } else if (manual) {
                    a.runOnUiThread(() -> Toast.makeText(a, "האפליקציה מעודכנת (גרסה " + BuildConfig.VERSION_CODE + ")", Toast.LENGTH_LONG).show());
                }
            } catch (Exception e) {
                if (manual) a.runOnUiThread(() -> Toast.makeText(a, "לא הצלחתי לבדוק עדכונים. בדוק את החיבור לאינטרנט.", Toast.LENGTH_LONG).show());
            }
        }).start();
    }

    static String get(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(10000);
        c.setReadTimeout(15000);
        c.setRequestProperty("Accept", "application/vnd.github+json");
        c.setRequestProperty("User-Agent", "matzpen-app");
        c.setInstanceFollowRedirects(true);
        try (InputStream in = c.getInputStream()) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString("UTF-8");
        } finally {
            c.disconnect();
        }
    }
}
