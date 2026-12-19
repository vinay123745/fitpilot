package com.calros.app;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(StepCounterPlugin.class); // step counting (StepCounterPlugin.java)
        super.onCreate(savedInstanceState);
    }
}
