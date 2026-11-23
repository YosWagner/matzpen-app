package il.natur.matzpen;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.text.style.RelativeSizeSpan;
import android.text.style.StyleSpan;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** Home-screen widget: what needs attention now (check-ins, today's slots, urgent & important). */
public class TasksWidget extends AppWidgetProvider {
    static final String EXTRA_TASK = "taskId";
    static final String ACTION_REFRESH = "il.natur.matzpen.REFRESH";
    private static final int[] ROWS = {R.id.row0, R.id.row1, R.id.row2, R.id.row3, R.id.row4, R.id.row5, R.id.row6, R.id.row7};

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        SharedPreferences p = Bridge.prefs(ctx);
        render(ctx, p.getString("widgetJson", null), null);
        final PendingResult pr = goAsync();
        new Thread(() -> { try { fetch(ctx); } finally { pr.finish(); } }).start();
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (ACTION_REFRESH.equals(intent.getAction())) {
            render(ctx, Bridge.prefs(ctx).getString("widgetJson", null), "מרענן…");
            final PendingResult pr = goAsync();
            new Thread(() -> { try { fetch(ctx); } finally { pr.finish(); } }).start();
            return;
        }
        super.onReceive(ctx, intent);
    }

    static void refreshAll(Context ctx) {
        final Context app = ctx.getApplicationContext();
        new Thread(() -> fetch(app)).start();
    }

    static void fetch(Context ctx) {
        SharedPreferences p = Bridge.prefs(ctx);
        String url = p.getString("url", null), token = p.getString("token", null);
        if (url == null || token == null) { render(ctx, null, "פתח את האפליקציה כדי להתחבר לשרת"); return; }
        try {
            String body = UpdateChecker.get(url + (url.contains("?") ? "&" : "?") + "op=widget&token=" + Uri.encode(token));
            JSONObject j = new JSONObject(body);
            if (!j.optBoolean("ok")) {
                render(ctx, p.getString("widgetJson", null), "unauthorized".equals(j.optString("error")) ? "מפתח הגישה שגוי" : "שגיאה בשרת");
                return;
            }
            String w = j.getJSONObject("widget").toString();
            p.edit().putString("widgetJson", w).apply();
            render(ctx, w, null);
        } catch (Exception e) {
            render(ctx, p.getString("widgetJson", null), "אין חיבור; מוצג המידע האחרון");
        }
    }

    private static PendingIntent openApp(Context ctx, String taskId, int req) {
        Intent i = new Intent(ctx, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (taskId != null) { i.putExtra(EXTRA_TASK, taskId); i.setData(Uri.parse("matzpen://task/" + taskId)); }
        return PendingIntent.getActivity(ctx, req, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static void render(Context ctx, String json, String note) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, TasksWidget.class));
        if (ids == null || ids.length == 0) return;
        RemoteViews rv = new RemoteViews(ctx.getPackageName(), R.layout.widget);

        rv.setOnClickPendingIntent(R.id.header, openApp(ctx, null, 1000));
        Intent r = new Intent(ctx, TasksWidget.class).setAction(ACTION_REFRESH);
        rv.setOnClickPendingIntent(R.id.refresh, PendingIntent.getBroadcast(ctx, 1001, r, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));

        String sub = "";
        JSONArray items = null;
        try {
            if (json != null) {
                JSONObject w = new JSONObject(json);
                items = w.optJSONArray("items");
                JSONObject c = w.optJSONObject("counts");
                String time = new SimpleDateFormat("HH:mm", Locale.getDefault()).format(new Date(w.optLong("updated")));
                if (c != null) {
                    sub = c.optInt("open") + " פתוחות";
                    if (c.optInt("pending") > 0) sub += " · " + c.optInt("pending") + " לדיווח";
                }
                sub += (sub.isEmpty() ? "" : " · ") + "עודכן " + time;
            }
        } catch (Exception ignored) {}
        if (note != null) sub = note;
        rv.setTextViewText(R.id.subtitle, sub);

        int muted = ctx.getColor(R.color.widget_muted);
        int n = items == null ? 0 : items.length();
        for (int k = 0; k < ROWS.length; k++) {
            if (k < n) {
                JSONObject it = items.optJSONObject(k);
                SpannableStringBuilder sb = new SpannableStringBuilder();
                int color;
                try { color = Color.parseColor(it.optString("color", "#78837d")); } catch (Exception e) { color = muted; }
                sb.append("● ");
                sb.setSpan(new ForegroundColorSpan(color), 0, 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                int s = sb.length();
                sb.append(it.optString("title"));
                sb.setSpan(new StyleSpan(Typeface.BOLD), s, sb.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                String crumb = it.optString("crumb", ""), tag = it.optString("tag", "");
                String meta = (crumb.isEmpty() ? "" : crumb + " · ") + tag;
                if (!meta.isEmpty()) {
                    sb.append("\n");
                    int m = sb.length();
                    sb.append("   ").append(meta);
                    sb.setSpan(new RelativeSizeSpan(0.82f), m, sb.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                    int tagColor = "pending".equals(it.optString("kind")) || "late".equals(it.optString("kind")) ? ctx.getColor(R.color.widget_warn) : muted;
                    sb.setSpan(new ForegroundColorSpan(tagColor), m, sb.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                }
                rv.setTextViewText(ROWS[k], sb);
                rv.setViewVisibility(ROWS[k], View.VISIBLE);
                rv.setOnClickPendingIntent(ROWS[k], openApp(ctx, it.optString("id"), 2000 + k));
            } else {
                rv.setViewVisibility(ROWS[k], View.GONE);
            }
        }
        rv.setViewVisibility(R.id.empty, n == 0 ? View.VISIBLE : View.GONE);
        rv.setTextViewText(R.id.empty, json == null ? "עדיין אין נתונים. פתח את האפליקציה." : "אין כרגע משימות דחופות. אפשר לנשום.");
        rv.setOnClickPendingIntent(R.id.empty, openApp(ctx, null, 1002));
        mgr.updateAppWidget(ids, rv);
    }
}
