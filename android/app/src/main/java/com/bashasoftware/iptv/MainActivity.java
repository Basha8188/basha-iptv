package com.bashasoftware.iptv;

import android.app.UiModeManager;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

import org.json.JSONObject;

import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends BridgeActivity {
    private static final int PLAYBACK_REQUEST = 5109;
    private boolean bridgeAttached = false;
    private final ExecutorService castExecutor = Executors.newCachedThreadPool();

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        LocalIptvProxy.start();

        // Fix Android 15 (targetSdk 35) edge-to-edge overlap with status bar & navigation bar
        int bgDark = Color.parseColor("#07080d");
        getWindow().setStatusBarColor(bgDark);
        getWindow().setNavigationBarColor(bgDark);
        WindowInsetsControllerCompat insetsController =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (insetsController != null) {
            insetsController.setAppearanceLightStatusBars(false);
            insetsController.setAppearanceLightNavigationBars(false);
        }

        View contentView = findViewById(android.R.id.content);
        if (contentView != null) {
            contentView.setBackgroundColor(bgDark);
            ViewCompat.setOnApplyWindowInsetsListener(contentView, (v, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(contentView);
        }
    }

    @Override
    public void onStart() {
        super.onStart();
        LocalIptvProxy.start();
        AndroidCastManager.startGoogleCastDiscovery(this);

        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            WebSettings settings = webView.getSettings();
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setAllowUniversalAccessFromFileURLs(false);
            settings.setAllowFileAccessFromFileURLs(false);
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);

            if (!bridgeAttached) {
                webView.addJavascriptInterface(new BashaAndroidBridge(), "BashaAndroid");
                bridgeAttached = true;
            }
        }
    }

    @Override
    public void onDestroy() {
        castExecutor.shutdownNow();
        LocalIptvProxy.stop();
        super.onDestroy();
    }

    private void invokeJsCallback(String callbackName, String jsonPayload) {
        if (callbackName == null || callbackName.isEmpty()) return;
        String safeName = callbackName.replaceAll("[^a-zA-Z0-9_$]", "");
        runOnUiThread(() -> {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                String js = "if (typeof window['" + safeName + "'] === 'function') { window['"
                    + safeName + "'](" + jsonPayload + "); }";
                this.bridge.getWebView().evaluateJavascript(js, null);
            }
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != PLAYBACK_REQUEST || resultCode != RESULT_OK || data == null || bridge == null) return;
        JSONObject progress = new JSONObject();
        try {
            progress.put("channelId", data.getStringExtra(NativePlayerActivity.EXTRA_CHANNEL_ID));
            progress.put("position", data.getLongExtra(NativePlayerActivity.EXTRA_POSITION, 0) / 1000.0);
            progress.put("duration", data.getLongExtra(NativePlayerActivity.EXTRA_DURATION, 0) / 1000.0);
            bridge.getWebView().evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('basha:native-progress',{detail:" + progress + "}))", null);
        } catch (Exception ignored) {}
    }

    private volatile String pendingQueueJson = null;
    private volatile int pendingQueueIndex = 0;

    public class BashaAndroidBridge {
        @JavascriptInterface
        public boolean isTelevision() {
            UiModeManager mode = getSystemService(UiModeManager.class);
            return mode != null && mode.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION;
        }

        @JavascriptInterface
        public void setNativeChannelQueue(String queueJson, int currentIndex) {
            pendingQueueJson = queueJson;
            pendingQueueIndex = Math.max(0, currentIndex);
        }

        @JavascriptInterface
        public void openNativePlayer(String url, String title, String userAgent, String kind, double positionSeconds, String channelId) {
            final String qJson = pendingQueueJson;
            final int qIdx = pendingQueueIndex;
            pendingQueueJson = null;
            pendingQueueIndex = 0;
            runOnUiThread(() -> {
                Intent intent = new Intent(MainActivity.this, NativePlayerActivity.class);
                intent.putExtra(NativePlayerActivity.EXTRA_URL, url);
                intent.putExtra(NativePlayerActivity.EXTRA_TITLE, title);
                intent.putExtra(NativePlayerActivity.EXTRA_USER_AGENT, userAgent);
                intent.putExtra(NativePlayerActivity.EXTRA_KIND, kind);
                intent.putExtra(NativePlayerActivity.EXTRA_POSITION, (long) (Math.max(0, positionSeconds) * 1000));
                intent.putExtra(NativePlayerActivity.EXTRA_CHANNEL_ID, channelId);
                if (qJson != null && !qJson.isEmpty()) {
                    intent.putExtra(NativePlayerActivity.EXTRA_QUEUE_JSON, qJson);
                    intent.putExtra(NativePlayerActivity.EXTRA_QUEUE_INDEX, qIdx);
                }
                startActivityForResult(intent, PLAYBACK_REQUEST);
            });
        }

        @JavascriptInterface
        public void setLandscape(boolean landscape) {
            runOnUiThread(() -> {
                setRequestedOrientation(landscape
                    ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                    : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                WindowInsetsControllerCompat controller =
                    WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
                if (controller != null) {
                    if (landscape) {
                        controller.hide(WindowInsetsCompat.Type.systemBars());
                        controller.setSystemBarsBehavior(
                            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                        );
                    } else {
                        controller.show(WindowInsetsCompat.Type.systemBars());
                    }
                }
            });
        }

        @JavascriptInterface
        public void discoverTvsAsync(String callbackName) {
            castExecutor.execute(() -> {
                List<AndroidCastManager.TvDevice> devices =
                    AndroidCastManager.discoverAllTvs(getApplicationContext());
                String json = AndroidCastManager.toJson(devices);
                invokeJsCallback(callbackName, json);
            });
        }

        @JavascriptInterface
        public void castToDeviceAsync(
            String type,
            String targetIdOrControlUrl,
            String streamUrl,
            String title,
            String kind,
            String userAgent,
            double positionSeconds,
            String callbackName
        ) {
            castExecutor.execute(() -> AndroidCastManager.castToDevice(
                getApplicationContext(),
                type,
                targetIdOrControlUrl,
                streamUrl,
                title,
                kind,
                userAgent,
                (long) (Math.max(0, positionSeconds) * 1000),
                (ok, message) -> {
                    JSONObject result = new JSONObject();
                    try {
                        result.put("ok", ok);
                        result.put("message", message);
                    } catch (Exception ignored) {}
                    invokeJsCallback(callbackName, result.toString());
                }
            ));
        }

        @JavascriptInterface
        public void disconnectCast() {
            AndroidCastManager.disconnectCast(getApplicationContext());
        }
    }
}
