package com.calros.app;

import android.Manifest;
import android.content.Context;
import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Step counting for the web app (window.Capacitor.Plugins.StepCounter):
 *   status()  → { available, enabled, permission, since, lastAt }
 *   enable()  → asks for "Physical activity" if needed, starts counting; returns read()'s answer
 *   read()    → reads the sensor now and returns { days: { "2026-12-19": 4210, … }, since, … }
 *   disable() → stops counting (the days already counted stay)
 * Steps stay on the phone here; the web app copies each day's total into that day's log.
 */
@CapacitorPlugin(
    name = "StepCounter",
    permissions = { @Permission(strings = { Manifest.permission.ACTIVITY_RECOGNITION }, alias = "activity") }
)
public class StepCounterPlugin extends Plugin {

    private Context ctx() {
        return getContext().getApplicationContext();
    }

    private String permission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return "granted";
        PermissionState s = getPermissionState("activity");
        return s == null ? "prompt" : s.toString();
    }

    private JSObject state() {
        Context c = ctx();
        JSObject o = new JSObject();
        o.put("available", StepSensor.available(c));
        o.put("enabled", StepStore.enabled(c) && StepSensor.permitted(c));
        o.put("permission", permission());
        o.put("since", StepStore.since(c));
        o.put("lastAt", StepStore.lastAt(c));
        return o;
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(state());
    }

    @PluginMethod
    public void enable(PluginCall call) {
        if (!StepSensor.available(ctx())) {
            JSObject o = state();
            o.put("reason", "no_sensor");
            call.resolve(o);
            return;
        }
        if (StepSensor.permitted(ctx())) start(call);
        else requestPermissionForAlias("activity", call, "permissionDone");
    }

    @PermissionCallback
    private void permissionDone(PluginCall call) {
        if (StepSensor.permitted(ctx())) start(call);
        else {
            JSObject o = state();
            o.put("reason", "denied");
            call.resolve(o);
        }
    }

    private void start(PluginCall call) {
        StepStore.setEnabled(ctx(), true);
        StepWorker.schedule(ctx());
        readNow(call);
    }

    @PluginMethod
    public void read(PluginCall call) {
        readNow(call);
    }

    private void readNow(final PluginCall call) {
        new Thread(() -> {
            Context c = ctx();
            if (StepStore.enabled(c) && StepSensor.permitted(c)) {
                StepWorker.schedule(c); // keeps the 15-minute readings going (does nothing if already set up)
                long total = StepSensor.read(c, 2500);
                if (total >= 0) StepStore.record(c, total);
            }
            JSObject o = state();
            try {
                o.put("days", new JSObject(StepStore.days(c).toString()));
            } catch (Exception e) {
                o.put("days", new JSObject());
            }
            o.put("today", StepStore.today());
            call.resolve(o);
        }, "calros-steps-read").start();
    }

    @PluginMethod
    public void disable(PluginCall call) {
        StepStore.setEnabled(ctx(), false);
        StepWorker.cancel(ctx());
        call.resolve(state());
    }
}
