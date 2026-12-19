package com.calros.app;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;

import androidx.core.content.ContextCompat;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

/** Reads the phone's built-in step counter once. Never call it on the main thread: it waits for the sensor. */
final class StepSensor {
    private StepSensor() {}

    static Sensor sensor(Context c) {
        SensorManager sm = (SensorManager) c.getSystemService(Context.SENSOR_SERVICE);
        return sm == null ? null : sm.getDefaultSensor(Sensor.TYPE_STEP_COUNTER);
    }

    static boolean available(Context c) {
        return sensor(c) != null;
    }

    /** Android 10 and later ask the person for "Physical activity"; older phones don't. */
    static boolean permitted(Context c) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return true;
        return ContextCompat.checkSelfPermission(c, Manifest.permission.ACTIVITY_RECOGNITION) == PackageManager.PERMISSION_GRANTED;
    }

    /** Steps since the phone was switched on, or -1 when the sensor gives nothing in time. */
    static long read(Context c, long timeoutMs) {
        Sensor s = sensor(c);
        if (s == null || !permitted(c)) return -1;
        SensorManager sm = (SensorManager) c.getSystemService(Context.SENSOR_SERVICE);
        final AtomicLong value = new AtomicLong(-1);
        final CountDownLatch got = new CountDownLatch(1);
        HandlerThread t = new HandlerThread("calros-steps");
        t.start();
        SensorEventListener l = new SensorEventListener() {
            @Override
            public void onSensorChanged(SensorEvent e) {
                if (e.values != null && e.values.length > 0) {
                    value.set((long) e.values[0]);
                    got.countDown();
                }
            }

            @Override
            public void onAccuracyChanged(Sensor sensor, int accuracy) {}
        };
        try {
            if (!sm.registerListener(l, s, SensorManager.SENSOR_DELAY_NORMAL, new Handler(t.getLooper()))) return -1;
            got.await(timeoutMs, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        } finally {
            sm.unregisterListener(l);
            t.quitSafely();
        }
        return value.get();
    }
}
