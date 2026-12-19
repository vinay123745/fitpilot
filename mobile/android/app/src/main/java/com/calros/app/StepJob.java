package com.calros.app;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

/** Every 15 minutes, in the background: reads the step sensor so each day's steps land on that day. */
public class StepJob extends JobService {
    static final int ID = 7104;
    private static final long EVERY_MS = 15 * 60 * 1000L;

    @Override
    public boolean onStartJob(final JobParameters params) {
        final Context c = getApplicationContext();
        if (!StepStore.enabled(c)) return false;
        new Thread(() -> {
            long total = StepSensor.read(c, 8000);
            if (total >= 0) StepStore.record(c, total);
            jobFinished(params, false);
        }, "calros-steps-job").start();
        return true; // still working on another thread
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return false; // the next reading comes in 15 minutes anyway
    }

    static JobScheduler scheduler(Context c) {
        return (JobScheduler) c.getApplicationContext().getSystemService(Context.JOB_SCHEDULER_SERVICE);
    }

    /** Sets up the 15-minute readings, unless they're already set up. */
    static void schedule(Context c) {
        JobScheduler js = scheduler(c);
        if (js == null || js.getPendingJob(ID) != null) return;
        JobInfo job = new JobInfo.Builder(ID, new ComponentName(c.getApplicationContext(), StepJob.class))
            .setPeriodic(EVERY_MS)
            .setPersisted(true) // keeps going after the phone restarts
            .build();
        try {
            js.schedule(job);
        } catch (Exception ignored) {}
    }

    static void cancel(Context c) {
        JobScheduler js = scheduler(c);
        if (js != null) js.cancel(ID);
    }
}
