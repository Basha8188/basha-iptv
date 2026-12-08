package com.bashasoftware.iptv;

import android.content.Intent;
import android.content.pm.ActivityInfo;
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
            settings.setAllowUniversalAccessFromFileURLs(true);
            settings.setAllowFileAccessFromFileURLs(true);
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

    public class BashaAndroidBridge {
        @JavascriptInterface
        public void openNativePlayer(String url, String title, String userAgent) {
            runOnUiThread(() -> {
                Intent intent = new Intent(MainActivity.this, NativePlayerActivity.class);
                intent.putExtra(NativePlayerActivity.EXTRA_URL, url);
                intent.putExtra(NativePlayerActivity.EXTRA_TITLE, title);
                intent.putExtra(NativePlayerActivity.EXTRA_USER_AGENT, userAgent);
                startActivity(intent);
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
            String callbackName
        ) {
            castExecutor.execute(() -> AndroidCastManager.castToDevice(
                getApplicationContext(),
                type,
                targetIdOrControlUrl,
                streamUrl,
                title,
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
