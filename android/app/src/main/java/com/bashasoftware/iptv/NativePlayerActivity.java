package com.bashasoftware.iptv;

import android.app.AlertDialog;
import android.app.PendingIntent;
import android.app.PictureInPictureParams;
import android.app.RemoteAction;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.os.Bundle;
import android.util.Rational;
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
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@OptIn(markerClass = UnstableApi.class)
public class NativePlayerActivity extends AppCompatActivity {

    public static final String EXTRA_URL = "stream_url";
    public static final String EXTRA_TITLE = "stream_title";
    public static final String EXTRA_USER_AGENT = "stream_ua";

    private static final String ACTION_PIP_TOGGLE_PLAY = "com.bashasoftware.iptv.PIP_TOGGLE_PLAY";

    private ExoPlayer player;
    private PlayerView playerView;
    private LinearLayout topBar;
    private TextView titleView;
    private int resizeIndex = 0;
    private boolean isLandscape = true;
    private int retryAttempts = 0;
    private boolean pipReceiverRegistered = false;

    private String currentUrl = "";
    private String currentTitle = "Basha IPTV";
    private String currentUserAgent = "BashaIPTV/2.0 (SmartTV; Android TV)";

    private final ExecutorService castExecutor = Executors.newSingleThreadExecutor();

    private final int[] resizeModes = new int[] {
        AspectRatioFrameLayout.RESIZE_MODE_FIT,
        AspectRatioFrameLayout.RESIZE_MODE_FILL,
        AspectRatioFrameLayout.RESIZE_MODE_ZOOM
    };
    private final String[] resizeLabels = new String[] { "Fit", "Fill", "Zoom" };

    private final BroadcastReceiver pipActionReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (ACTION_PIP_TOGGLE_PLAY.equals(intent.getAction()) && player != null) {
                if (player.isPlaying()) {
                    player.pause();
                } else {
                    player.play();
                }
                updatePipParams();
            }
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Force Landscape + Keep Screen On + True Immersive Fullscreen
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        enableImmersiveMode();

        if (!extractIntentExtras(getIntent())) {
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

        // Sleek floating top bar (Back + Title + PiP + Cast + Aspect Ratio + Rotate)
        topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        int padH = dp(14);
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

        titleView = new TextView(this);
        titleView.setText(currentTitle);
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        titleView.setMaxLines(1);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
            0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f
        );
        titleParams.setMargins(dp(10), 0, dp(10), 0);
        titleView.setLayoutParams(titleParams);
        topBar.addView(titleView);

        // Picture-in-Picture (Floating Mini-Player like YouTube)
        if (supportsPip()) {
            TextView pipBtn = makePillButton("⧉ تصغير", Color.parseColor("#CC0ea5e9"));
            LinearLayout.LayoutParams pipParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
            );
            pipParams.setMarginEnd(dp(8));
            pipBtn.setLayoutParams(pipParams);
            pipBtn.setOnClickListener(v -> enterPiPMode());
            topBar.addView(pipBtn);
        }

        // Cast to Smart TV button
        TextView castBtn = makePillButton("📺 بث", Color.parseColor("#CC10b981"));
        LinearLayout.LayoutParams castParams = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        castParams.setMarginEnd(dp(8));
        castBtn.setLayoutParams(castParams);
        castBtn.setOnClickListener(v -> showCastDialog());
        topBar.addView(castBtn);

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
            (PlayerView.ControllerVisibilityListener) visibility -> {
                if (isInPipModeNow()) {
                    topBar.setVisibility(View.GONE);
                } else {
                    topBar.setVisibility(visibility);
                }
            }
        );

        registerPipReceiver();
        initPlayer(currentUrl, currentUserAgent);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (extractIntentExtras(intent)) {
            if (titleView != null) titleView.setText(currentTitle);
            retryAttempts = 0;
            if (player != null) {
                player.setMediaItem(MediaItem.fromUri(currentUrl));
                player.prepare();
                player.setPlayWhenReady(true);
            } else {
                initPlayer(currentUrl, currentUserAgent);
            }
        }
    }

    private boolean extractIntentExtras(Intent intent) {
        if (intent == null) return false;
        String url = intent.getStringExtra(EXTRA_URL);
        if (url == null || url.isEmpty()) return false;
        String title = intent.getStringExtra(EXTRA_TITLE);
        String ua = intent.getStringExtra(EXTRA_USER_AGENT);
        currentUrl = url;
        currentTitle = (title != null && !title.isEmpty()) ? title : "Basha IPTV";
        currentUserAgent = (ua != null && !ua.isEmpty()) ? ua : "BashaIPTV/2.0 (SmartTV; Android TV)";
        return true;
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
            public void onIsPlayingChanged(boolean isPlaying) {
                updatePipParams();
            }

            @Override
            public void onVideoSizeChanged(@NonNull VideoSize videoSize) {
                updatePipParams();
            }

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
        updatePipParams();
    }

    private boolean supportsPip() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);
    }

    private boolean isInPipModeNow() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && isInPictureInPictureMode();
    }

    private PictureInPictureParams buildPipParams() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null;

        Rational aspect = new Rational(16, 9);
        if (player != null) {
            VideoSize vs = player.getVideoSize();
            if (vs.width > 0 && vs.height > 0) {
                float ratio = (float) vs.width / (float) vs.height;
                if (ratio >= 0.45f && ratio <= 2.35f) {
                    aspect = new Rational(vs.width, vs.height);
                }
            }
        }

        boolean playing = player != null && player.isPlaying();
        Intent toggleIntent = new Intent(ACTION_PIP_TOGGLE_PLAY).setPackage(getPackageName());
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pendingIntent = PendingIntent.getBroadcast(this, 101, toggleIntent, piFlags);
        Icon icon = Icon.createWithResource(
            this,
            playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play
        );
        String label = playing ? "إيقاف مؤقت" : "تشغيل";
        RemoteAction playPauseAction = new RemoteAction(icon, label, label, pendingIntent);

        PictureInPictureParams.Builder builder = new PictureInPictureParams.Builder()
            .setAspectRatio(aspect)
            .setActions(Collections.singletonList(playPauseAction));

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setAutoEnterEnabled(playing);
            builder.setSeamlessResizeEnabled(true);
        }
        return builder.build();
    }

    private void updatePipParams() {
        if (!supportsPip() || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        try {
            PictureInPictureParams params = buildPipParams();
            if (params != null) {
                setPictureInPictureParams(params);
            }
        } catch (Exception ignored) {
            // ignore on devices with restricted PiP state
        }
    }

    private void enterPiPMode() {
        if (!supportsPip() || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            Toast.makeText(this, "وضع الشاشة المصغرة غير مدعوم على هذا الجهاز", Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            topBar.setVisibility(View.GONE);
            playerView.hideController();
            PictureInPictureParams params = buildPipParams();
            if (params != null) {
                enterPictureInPictureMode(params);
            }
        } catch (Exception e) {
            Toast.makeText(this, "تأكد من تفعيل إذن صورة داخل صورة للتطبيق من الإعدادات", Toast.LENGTH_LONG).show();
        }
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (supportsPip() && player != null && player.isPlaying() && !isInPipModeNow()) {
            enterPiPMode();
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, @NonNull Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        if (isInPictureInPictureMode) {
            topBar.setVisibility(View.GONE);
            playerView.hideController();
            playerView.setUseController(false);
        } else {
            playerView.setUseController(true);
            enableImmersiveMode();
            if (player != null && !player.isPlaying()) {
                player.setPlayWhenReady(true);
            }
        }
    }

    private void showCastDialog() {
        Toast.makeText(this, "جاري البحث عن الشاشات على نفس الواي فاي...", Toast.LENGTH_SHORT).show();

        castExecutor.execute(() -> {
            List<AndroidCastManager.TvDevice> devices = AndroidCastManager.discoverAllTvs(getApplicationContext());
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;

                if (devices.isEmpty()) {
                    new AlertDialog.Builder(this)
                        .setTitle("لم يتم العثور على شاشات على الواي فاي")
                        .setMessage("تأكد أن الشاشة الذكية (Android TV / Google TV / Samsung / LG) والموبايل متصلين بنفس شبكة الواي فاي، ثم اضغط إعادة البحث.")
                        .setPositiveButton("إعادة البحث", (d, w) -> showCastDialog())
                        .setNegativeButton("إغلاق", null)
                        .show();
                    return;
                }

                List<String> labels = new ArrayList<>();
                for (AndroidCastManager.TvDevice dev : devices) {
                    String badge = "cast".equals(dev.type) ? "Cast" : "DLNA";
                    labels.add("📺 " + dev.name + "  [" + badge + "]");
                }
                labels.add("⏹ إيقاف البث على الشاشة");

                new AlertDialog.Builder(this)
                    .setTitle("اختر الشاشة للبث المباشر (" + devices.size() + ")")
                    .setItems(labels.toArray(new String[0]), (dialog, which) -> {
                        if (which < devices.size()) {
                            AndroidCastManager.TvDevice chosen = devices.get(which);
                            Toast.makeText(this, "جاري الإرسال إلى " + chosen.name + "...", Toast.LENGTH_SHORT).show();
                            castExecutor.execute(() -> AndroidCastManager.castToDevice(
                                getApplicationContext(),
                                chosen.type,
                                chosen.controlUrl,
                                currentUrl,
                                currentTitle,
                                (ok, msg) -> runOnUiThread(() -> Toast.makeText(
                                    NativePlayerActivity.this,
                                    ok ? msg : ("تعذر الإرسال: " + msg),
                                    Toast.LENGTH_LONG
                                ).show())
                            ));
                        } else {
                            AndroidCastManager.disconnectCast(getApplicationContext());
                            Toast.makeText(this, "تم إيقاف البث على الشاشة", Toast.LENGTH_SHORT).show();
                        }
                    })
                    .setNeutralButton("إعادة البحث", (d, w) -> showCastDialog())
                    .setNegativeButton("إلغاء", null)
                    .show();
            });
        });
    }

    private void registerPipReceiver() {
        if (pipReceiverRegistered) return;
        IntentFilter filter = new IntentFilter(ACTION_PIP_TOGGLE_PLAY);
        ContextCompat.registerReceiver(
            this,
            pipActionReceiver,
            filter,
            ContextCompat.RECEIVER_NOT_EXPORTED
        );
        pipReceiverRegistered = true;
    }

    private TextView makePillButton(String text, int bgColor) {
        TextView tv = new TextView(this);
        tv.setText(text);
        tv.setTextColor(Color.WHITE);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        tv.setPadding(dp(11), dp(7), dp(11), dp(7));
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
        if (!isInPipModeNow()) {
            enableImmersiveMode();
            if (player != null) player.setPlayWhenReady(true);
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        // Do NOT pause playback when transitioning into Picture-in-Picture mode!
        if (!isInPipModeNow() && player != null) {
            player.setPlayWhenReady(false);
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (player != null) {
            player.setPlayWhenReady(false);
        }
    }

    @Override
    protected void onDestroy() {
        if (pipReceiverRegistered) {
            try { unregisterReceiver(pipActionReceiver); } catch (Exception ignored) {}
            pipReceiverRegistered = false;
        }
        castExecutor.shutdownNow();
        if (player != null) {
            player.release();
            player = null;
        }
        super.onDestroy();
    }
}
