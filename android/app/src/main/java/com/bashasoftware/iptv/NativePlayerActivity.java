package com.bashasoftware.iptv;

import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

@OptIn(markerClass = UnstableApi.class)
public class NativePlayerActivity extends AppCompatActivity {

    public static final String EXTRA_URL = "stream_url";
    public static final String EXTRA_TITLE = "stream_title";
    public static final String EXTRA_USER_AGENT = "stream_ua";

    private ExoPlayer player;
    private PlayerView playerView;
    private LinearLayout topBar;
    private int resizeIndex = 0;
    private boolean isLandscape = true;
    private int retryAttempts = 0;

    private final int[] resizeModes = new int[] {
        AspectRatioFrameLayout.RESIZE_MODE_FIT,
        AspectRatioFrameLayout.RESIZE_MODE_FILL,
        AspectRatioFrameLayout.RESIZE_MODE_ZOOM
    };
    private final String[] resizeLabels = new String[] { "Fit", "Fill", "Zoom" };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Force Landscape + Keep Screen On + True Immersive Fullscreen
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        enableImmersiveMode();

        String streamUrl = getIntent().getStringExtra(EXTRA_URL);
        String streamTitle = getIntent().getStringExtra(EXTRA_TITLE);
        String userAgent = getIntent().getStringExtra(EXTRA_USER_AGENT);
        if (streamTitle == null || streamTitle.isEmpty()) streamTitle = "Basha IPTV";
        if (userAgent == null || userAgent.isEmpty()) {
            userAgent = "BashaIPTV/2.0 (SmartTV; Android TV)";
        }

        if (streamUrl == null || streamUrl.isEmpty()) {
            Toast.makeText(this, "رابط البث غير صالح", Toast.LENGTH_SHORT).show();
            finish();
            return;
        }

        // Build full-bleed layout programmatically (zero XML layout risk)
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        playerView = new PlayerView(this);
        playerView.setLayoutParams(new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ));
        playerView.setBackgroundColor(Color.BLACK);
        playerView.setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING);
        playerView.setControllerShowTimeoutMs(3800);
        playerView.setControllerAutoShow(true);
        playerView.setUseController(true);
        root.addView(playerView);

        // Sleek floating top bar (Back + Title + Aspect Ratio + Rotate)
        topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        int padH = dp(16);
        int padV = dp(12);
        topBar.setPadding(padH, padV, padH, padV);
        GradientDrawable grad = new GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            new int[] { Color.parseColor("#CC07080d"), Color.TRANSPARENT }
        );
        topBar.setBackground(grad);
        FrameLayout.LayoutParams topParams = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.TOP
        );
        topBar.setLayoutParams(topParams);

        TextView backBtn = makePillButton("✕ رجوع", Color.parseColor("#99000000"));
        backBtn.setOnClickListener(v -> finish());
        topBar.addView(backBtn);

        TextView titleView = new TextView(this);
        titleView.setText(streamTitle);
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        titleView.setMaxLines(1);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
            0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f
        );
        titleParams.setMargins(dp(12), 0, dp(12), 0);
        titleView.setLayoutParams(titleParams);
        topBar.addView(titleView);

        TextView aspectBtn = makePillButton("Fit", Color.parseColor("#CC7c3aed"));
        aspectBtn.setOnClickListener(v -> {
            resizeIndex = (resizeIndex + 1) % resizeModes.length;
            playerView.setResizeMode(resizeModes[resizeIndex]);
            aspectBtn.setText(resizeLabels[resizeIndex]);
        });
        topBar.addView(aspectBtn);

        TextView rotateBtn = makePillButton("↻", Color.parseColor("#99000000"));
        LinearLayout.LayoutParams rotParams = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        rotParams.setMarginStart(dp(8));
        rotateBtn.setLayoutParams(rotParams);
        rotateBtn.setOnClickListener(v -> {
            isLandscape = !isLandscape;
            setRequestedOrientation(isLandscape
                ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                : ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT);
        });
        topBar.addView(rotateBtn);

        root.addView(topBar);
        setContentView(root);

        // Sync top bar visibility with PlayerView controller
        playerView.setControllerVisibilityListener(
            (PlayerView.ControllerVisibilityListener) visibility -> topBar.setVisibility(visibility)
        );

        initPlayer(streamUrl, userAgent);
    }

    private void initPlayer(String streamUrl, String userAgent) {
        DefaultHttpDataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
            .setUserAgent(userAgent)
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15000)
            .setReadTimeoutMs(30000);

        DefaultTrackSelector trackSelector = new DefaultTrackSelector(this);
        trackSelector.setParameters(
            trackSelector.buildUponParameters()
                .setMaxVideoSizeSd() // cleared below
                .clearVideoSizeConstraints()
                .setPreferredAudioLanguages("ar", "ara", "en", "eng")
                .setPreferredTextLanguages("ar", "ara", "en", "eng")
        );

        player = new ExoPlayer.Builder(this)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(httpFactory))
            .setTrackSelector(trackSelector)
            .build();

        playerView.setPlayer(player);

        player.addListener(new Player.Listener() {
            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                if (retryAttempts < 2) {
                    retryAttempts++;
                    player.prepare();
                    player.play();
                } else {
                    Toast.makeText(
                        NativePlayerActivity.this,
                        "تعذر تشغيل البث: " + error.getErrorCodeName(),
                        Toast.LENGTH_LONG
                    ).show();
                }
            }
        });

        MediaItem mediaItem = MediaItem.fromUri(streamUrl);
        player.setMediaItem(mediaItem);
        player.prepare();
        player.setPlayWhenReady(true);
    }

    private TextView makePillButton(String text, int bgColor) {
        TextView tv = new TextView(this);
        tv.setText(text);
        tv.setTextColor(Color.WHITE);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        tv.setPadding(dp(12), dp(7), dp(12), dp(7));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(bgColor);
        bg.setCornerRadius(dp(12));
        tv.setBackground(bg);
        tv.setFocusable(true);
        tv.setClickable(true);
        return tv;
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()
        ));
    }

    private void enableImmersiveMode() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (controller != null) {
            controller.hide(WindowInsetsCompat.Type.systemBars());
            controller.setSystemBarsBehavior(
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            );
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        enableImmersiveMode();
        if (player != null) player.setPlayWhenReady(true);
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (player != null) player.setPlayWhenReady(false);
    }

    @Override
    protected void onDestroy() {
        if (player != null) {
            player.release();
            player = null;
        }
        super.onDestroy();
    }
}
