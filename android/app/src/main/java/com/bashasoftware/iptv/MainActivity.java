package com.bashasoftware.iptv;

import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private boolean bridgeAttached = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        LocalIptvProxy.start();
    }

    @Override
    public void onStart() {
        super.onStart();
        LocalIptvProxy.start();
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
        LocalIptvProxy.stop();
        super.onDestroy();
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
    }
}
