package com.calros.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.provider.Settings;

import org.json.JSONException;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;

/**
 * Daily step totals, kept on the phone.
 *
 * The phone's step sensor gives one running number: steps since the phone was last switched on. Each reading is
 * compared with the one before and the difference is added to today's total. A restart sets the sensor back to 0,
 * so after one the whole new number counts. Readings come when the app opens and every 15 minutes in the background
 * (StepWorker), so steps land on the right day, give or take the last 15 minutes before midnight.
 */
final class StepStore {
    static final String PREFS = "calros_steps";
    private static final int KEEP_DAYS = 90;
    private static final long MAX_DAY = 100000;

    private StepStore() {}

    static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static String today() {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
    }

    /** Which start-up of the phone this is (goes up by 1 at every restart), or -1 if the phone doesn't say. */
    private static int bootCount(Context c) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return -1;
        try {
            return Settings.Global.getInt(c.getContentResolver(), Settings.Global.BOOT_COUNT, -1);
        } catch (Exception e) {
            return -1;
        }
    }

    /** Adds a new sensor reading to the daily totals. */
    static synchronized void record(Context c, long sensorTotal) {
        if (sensorTotal < 0) return;
        SharedPreferences p = prefs(c);
        String day = today();
        int boot = bootCount(c);
        JSONObject days = days(c);
        long add;
        if (!p.contains("lastCount")) {
            add = 0; // the first reading only sets the starting point: count from now
            p.edit().putString("since", day).putLong("sinceAt", System.currentTimeMillis()).apply();
        } else {
            long lastCount = p.getLong("lastCount", 0);
            int lastBoot = p.getInt("lastBoot", -1);
            boolean restarted = sensorTotal < lastCount || (boot >= 0 && lastBoot >= 0 && boot != lastBoot);
            add = restarted ? sensorTotal : sensorTotal - lastCount;
        }
        if (add < 0) add = 0;
        try {
            long now = Math.min(MAX_DAY, days.optLong(day, 0) + add);
            days.put(day, now);
            trim(days);
        } catch (JSONException ignored) {}
        p.edit()
            .putLong("lastCount", sensorTotal)
            .putInt("lastBoot", boot)
            .putString("lastDay", day)
            .putLong("lastAt", System.currentTimeMillis())
            .putString("days", days.toString())
            .apply();
    }

    static synchronized JSONObject days(Context c) {
        try {
            return new JSONObject(prefs(c).getString("days", "{}"));
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    /** Keeps the last KEEP_DAYS days. */
    private static void trim(JSONObject days) {
        List<String> keys = new ArrayList<>();
        Iterator<String> it = days.keys();
        while (it.hasNext()) keys.add(it.next());
        if (keys.size() <= KEEP_DAYS) return;
        Collections.sort(keys);
        for (int i = 0; i < keys.size() - KEEP_DAYS; i++) days.remove(keys.get(i));
    }

    static boolean enabled(Context c) {
        return prefs(c).getBoolean("enabled", false);
    }

    static void setEnabled(Context c, boolean on) {
        SharedPreferences.Editor e = prefs(c).edit().putBoolean("enabled", on);
        // turning it back on starts counting afresh from that moment
        if (!on) e.remove("lastCount").remove("lastBoot");
        e.apply();
    }

    static String since(Context c) {
        return prefs(c).getString("since", null);
    }

    static long lastAt(Context c) {
        return prefs(c).getLong("lastAt", 0);
    }
}
