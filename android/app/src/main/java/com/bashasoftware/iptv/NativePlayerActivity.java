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
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Rational;
import android.util.TypedValue;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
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
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

import org.json.JSONArray;
import org.json.JSONObject;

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
    public static final String EXTRA_KIND = "stream_kind";
    public static final String EXTRA_POSITION = "stream_position";
    public static final String EXTRA_DURATION = "stream_duration";
    public static final String EXTRA_CHANNEL_ID = "stream_channel_id";
    public static final String EXTRA_QUEUE_JSON = "stream_queue_json";
    public static final String EXTRA_QUEUE_INDEX = "stream_queue_index";

    private static class QueueEntry {
        final String id;
        final String name;
        final String url;
        final String kind;
        final String group;
        QueueEntry(String id, String name, String url, String kind, String group) {
            this.id = id;
            this.name = name;
            this.url = url;
            this.kind = kind;
            this.group = group;
        }
    }

    private final List<QueueEntry> channelQueue = new ArrayList<>();
    private int currentQueueIndex = 0;
    private TextView statsBadge;
    private TextView zapperBtn;

    private static final String ACTION_PIP_TOGGLE_PLAY = "com.bashasoftware.iptv.PIP_TOGGLE_PLAY";
    private static final long SEEK_INCREMENT_MS = 10_000;

    private ExoPlayer player;
    private DefaultTrackSelector trackSelector;
    private PlayerView playerView;
    private LinearLayout topBar;
    private TextView titleView;
    private TextView hudPill;
    private TextView unlockBtn;
    private boolean screenLocked = false;
    private int sleepTimerMinutes = 0;
    private final Handler uiHandler = new Handler(Looper.getMainLooper());
    private Runnable sleepTimerRunnable;
    private Runnable hideHudRunnable;
    private Runnable reconnectRunnable;
    private int resizeIndex = 0;
    private boolean isLandscape = true;
    private int retryAttempts = 0;
    private boolean pipReceiverRegistered = false;

    private String currentUrl = "";
    private String currentKind = "live";
    private long initialPosition;
    private String channelId;
    private String dlnaTarget;
    private boolean dlnaCanSeek;
    private boolean castInProgress;
    private boolean castPreviewing;
    private TextView castPreviewButton;
    private long castPosition;
    private float localVolumeBeforeCast = 1f;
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
        playerView.setShowPreviousButton(false);
        playerView.setShowNextButton(false);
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

        // Live Stream Stats Badge (4K / 1080p • FPS)
        statsBadge = makePillButton("", Color.parseColor("#881e1b4b"));
        statsBadge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        statsBadge.setVisibility(View.GONE);
        LinearLayout.LayoutParams statsParams = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        statsParams.setMarginEnd(dp(6));
        statsBadge.setLayoutParams(statsParams);
        topBar.addView(statsBadge);

        // In-Player Channel / Episode Zapper button
        zapperBtn = makePillButton("☰ القنوات", Color.parseColor("#CC4f46e5"));
        LinearLayout.LayoutParams zapParams = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        zapParams.setMarginEnd(dp(6));
        zapperBtn.setLayoutParams(zapParams);
        zapperBtn.setVisibility(channelQueue.size() > 1 ? View.VISIBLE : View.GONE);
        zapperBtn.setOnClickListener(v -> showChannelZapperDialog());
        topBar.addView(zapperBtn);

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

        castPreviewButton = makePillButton("عرض هنا", Color.parseColor("#CC334155"));
        castPreviewButton.setContentDescription("عرض الفيديو على الموبايل أثناء بثه على التلفزيون");
        castPreviewButton.setVisibility(View.GONE);
        castPreviewButton.setOnClickListener(v -> toggleCastPreview());
        topBar.addView(castPreviewButton);

        TextView aspectBtn = makePillButton("Fit", Color.parseColor("#CC7c3aed"));
        aspectBtn.setOnClickListener(v -> {
            resizeIndex = (resizeIndex + 1) % resizeModes.length;
            playerView.setResizeMode(resizeModes[resizeIndex]);
            aspectBtn.setText(resizeLabels[resizeIndex]);
        });
        topBar.addView(aspectBtn);

        TextView tracksBtn = makePillButton("⚙", Color.parseColor("#99000000"));
        LinearLayout.LayoutParams tracksParams = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        tracksParams.setMarginStart(dp(6));
        tracksBtn.setLayoutParams(tracksParams);
        tracksBtn.setOnClickListener(v -> showTracksDialog());
        topBar.addView(tracksBtn);

        TextView sleepBtn = makePillButton("⏱", Color.parseColor("#99000000"));
        LinearLayout.LayoutParams sleepParams = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        sleepParams.setMarginStart(dp(6));
        sleepBtn.setLayoutParams(sleepParams);
        sleepBtn.setOnClickListener(v -> showSleepTimerDialog());
        topBar.addView(sleepBtn);

        TextView lockBtn = makePillButton("🔓", Color.parseColor("#99000000"));
        LinearLayout.LayoutParams lockParams = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        lockParams.setMarginStart(dp(6));
        lockBtn.setLayoutParams(lockParams);
        lockBtn.setOnClickListener(v -> setScreenLocked(true));
        topBar.addView(lockBtn);

        TextView rotateBtn = makePillButton("↻", Color.parseColor("#99000000"));
        LinearLayout.LayoutParams rotParams = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        rotParams.setMarginStart(dp(6));
        rotateBtn.setLayoutParams(rotParams);
        rotateBtn.setOnClickListener(v -> {
            isLandscape = !isLandscape;
            setRequestedOrientation(isLandscape
                ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                : ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT);
        });
        topBar.addView(rotateBtn);

        root.addView(topBar);

        // Floating centered HUD pill for brightness / volume / double-tap seek feedback
        hudPill = makePillButton("", Color.parseColor("#CC07080d"));
        hudPill.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        hudPill.setPadding(dp(18), dp(10), dp(18), dp(10));
        hudPill.setVisibility(View.GONE);
        FrameLayout.LayoutParams hudParams = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.CENTER
        );
        hudPill.setLayoutParams(hudParams);
        root.addView(hudPill);

        // Floating unlock button shown only when screen is locked
        unlockBtn = makePillButton("🔒 فتح القفل", Color.parseColor("#CC7c3aed"));
        unlockBtn.setVisibility(View.GONE);
        FrameLayout.LayoutParams unlockParams = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.TOP | Gravity.START
        );
        unlockParams.setMargins(dp(16), dp(16), dp(16), dp(16));
        unlockBtn.setLayoutParams(unlockParams);
        unlockBtn.setOnClickListener(v -> setScreenLocked(false));
        root.addView(unlockBtn);

        attachTouchGestures();
        setContentView(root);

        // Sync top bar visibility with PlayerView controller
        playerView.setControllerVisibilityListener(
            (PlayerView.ControllerVisibilityListener) visibility -> {
                if (isInPipModeNow() || screenLocked) {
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
                setPlaybackItem(currentUrl, initialPosition);
                updateSeekButtons();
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
        channelId = intent.getStringExtra(EXTRA_CHANNEL_ID);
        String kind = intent.getStringExtra(EXTRA_KIND);
        currentKind = kind == null ? "live" : kind;
        initialPosition = "live".equals(currentKind) ? 0 : Math.max(0, intent.getLongExtra(EXTRA_POSITION, 0));
        currentTitle = (title != null && !title.isEmpty()) ? title : "Basha IPTV";
        currentUserAgent = (ua != null && !ua.isEmpty()) ? ua : "BashaIPTV/2.0 (SmartTV; Android TV)";
        parseChannelQueue(intent);
        if (zapperBtn != null) {
            zapperBtn.setVisibility(channelQueue.size() > 1 ? View.VISIBLE : View.GONE);
        }
        return true;
    }

    private void parseChannelQueue(Intent intent) {
        String json = intent.getStringExtra(EXTRA_QUEUE_JSON);
        if (json == null || json.isEmpty()) return;
        channelQueue.clear();
        try {
            JSONArray arr = new JSONArray(json);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                String qUrl = o.optString("url", "");
                if (qUrl.isEmpty()) continue;
                channelQueue.add(new QueueEntry(
                    o.optString("id", ""),
                    o.optString("name", "Channel"),
                    qUrl,
                    o.optString("kind", currentKind),
                    o.optString("group", "")
                ));
            }
            int idx = intent.getIntExtra(EXTRA_QUEUE_INDEX, 0);
            currentQueueIndex = Math.max(0, Math.min(idx, Math.max(0, channelQueue.size() - 1)));
        } catch (Exception ignored) {
            channelQueue.clear();
        }
    }

    private void initPlayer(String streamUrl, String userAgent) {
        DefaultHttpDataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
            .setUserAgent(userAgent)
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15000)
            .setReadTimeoutMs(30000);

        trackSelector = new DefaultTrackSelector(this);
        trackSelector.setParameters(
            trackSelector.buildUponParameters()
                .setMaxVideoSizeSd() // cleared below
                .clearVideoSizeConstraints()
                .setPreferredAudioLanguages("ar", "ara", "en", "eng")
                .setPreferredTextLanguages("ar", "ara", "en", "eng")
        );

        // Fast channel-zapping buffer tuning (starts playback noticeably quicker)
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
            .setBufferDurationsMs(15_000, 45_000, 1_200, 2_500)
            .build();

        player = new ExoPlayer.Builder(this)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(httpFactory))
            .setTrackSelector(trackSelector)
            .setLoadControl(loadControl)
            .setSeekBackIncrementMs(SEEK_INCREMENT_MS)
            .setSeekForwardIncrementMs(SEEK_INCREMENT_MS)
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
                updateStatsBadge(videoSize);
            }

            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (playbackState == Player.STATE_READY) {
                    retryAttempts = 0;
                    if (player != null) updateStatsBadge(player.getVideoSize());
                } else if (playbackState == Player.STATE_ENDED) {
                    // Auto-Next Episode for Series!
                    if ("series".equals(currentKind) && currentQueueIndex + 1 < channelQueue.size()) {
                        QueueEntry nextEp = channelQueue.get(currentQueueIndex + 1);
                        Toast.makeText(
                            NativePlayerActivity.this,
                            "جاري تشغيل الحلقة التالية: " + nextEp.name,
                            Toast.LENGTH_LONG
                        ).show();
                        switchToQueueIndex(currentQueueIndex + 1);
                    }
                }
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                if (retryAttempts < 4) {
                    retryAttempts++;
                    long delayMs = retryAttempts == 1 ? 1500L : retryAttempts == 2 ? 3000L : 6000L;
                    showHudPill("جاري إعادة الاتصال... (" + retryAttempts + "/4)");
                    if (reconnectRunnable != null) uiHandler.removeCallbacks(reconnectRunnable);
                    reconnectRunnable = () -> {
                        if (player != null && !isFinishing() && !isDestroyed()) {
                            player.prepare();
                            player.play();
                        }
                    };
                    uiHandler.postDelayed(reconnectRunnable, delayMs);
                } else {
                    Toast.makeText(
                        NativePlayerActivity.this,
                        "تعذر تشغيل البث: " + error.getErrorCodeName(),
                        Toast.LENGTH_LONG
                    ).show();
                }
            }
        });

        setPlaybackItem(streamUrl, initialPosition);
        updateSeekButtons();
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

    private void setPlaybackItem(String url, long position) {
        MediaItem item = createMediaItem(url);
        if ("live".equals(currentKind)) player.setMediaItem(item);
        else player.setMediaItem(item, position);
    }

    private MediaItem createMediaItem(String url) {
        MediaItem.Builder item = new MediaItem.Builder().setUri(url);
        if ("live".equals(currentKind)) {
            item.setLiveConfiguration(new MediaItem.LiveConfiguration.Builder()
                .setMinPlaybackSpeed(0.98f).setMaxPlaybackSpeed(1.05f).build());
        }
        return item.build();
    }

    private void updateSeekButtons() {
        boolean vod = !"live".equals(currentKind);
        playerView.setShowFastForwardButton(vod);
        playerView.setShowRewindButton(vod);
        android.view.View timeBar = playerView.findViewById(androidx.media3.ui.R.id.exo_progress);
        if (timeBar != null) timeBar.setVisibility(vod ? android.view.View.VISIBLE : android.view.View.GONE);
    }

    private void toggleCastPreview() {
        if (player == null || castInProgress) return;
        var remote = AndroidCastManager.activeClient(this);
        if (dlnaTarget == null && (remote == null || remote.getMediaStatus() == null
                || remote.getPlayerState() == com.google.android.gms.cast.MediaStatus.PLAYER_STATE_IDLE)) {
            restoreLocalPlayback();
            return;
        }
        castPreviewing = !castPreviewing;
        if (castPreviewing) {
            long position = "live".equals(currentKind) ? 0
                : remote == null ? castPosition : Math.max(0, remote.getApproximateStreamPosition());
            player.setVolume(0f);
            setPlaybackItem(currentUrl, position);
            player.prepare();
            player.play();
            castPreviewButton.setText("إخفاء المعاينة");
        } else {
            player.stop();
            castPreviewButton.setText("عرض هنا");
        }
    }

    private void restoreLocalPlayback() {
        castPreviewing = false;
        castPreviewButton.setVisibility(View.GONE);
        if (player == null) return;
        player.setVolume(localVolumeBeforeCast);
        if (player.getPlaybackState() != Player.STATE_IDLE) return;
        setPlaybackItem(currentUrl, castPosition);
        player.prepare();
        player.play();
    }

    private void showCastDialog() {
        if (castInProgress) return;
        if (dlnaTarget != null) { showDlnaControls(); return; }
        com.google.android.gms.cast.framework.media.RemoteMediaClient remote = AndroidCastManager.activeClient(this);
        if (remote != null && remote.getMediaInfo() != null && remote.getMediaStatus() != null
                && remote.getPlayerState() != com.google.android.gms.cast.MediaStatus.PLAYER_STATE_IDLE) {
            List<String> labels = new ArrayList<>();
            List<Runnable> actions = new ArrayList<>();
            labels.add(remote.isPaused() ? "تشغيل على الشاشة" : "إيقاف مؤقت على الشاشة");
            actions.add(() -> AndroidCastManager.toggleRemote(remote));
            if (remote.getMediaInfo().getStreamType() != com.google.android.gms.cast.MediaInfo.STREAM_TYPE_LIVE
                    && remote.getMediaStatus().isMediaCommandSupported(com.google.android.gms.cast.MediaStatus.COMMAND_SEEK)) {
                labels.add("رجوع 10 ثوانٍ");
                actions.add(() -> AndroidCastManager.seekRemote(remote, -10000));
                labels.add("تقديم 10 ثوانٍ");
                actions.add(() -> AndroidCastManager.seekRemote(remote, 10000));
            }
            labels.add("إيقاف البث على الشاشة");
            actions.add(() -> {
                AndroidCastManager.disconnectCast(getApplicationContext());
                restoreLocalPlayback();
            });
            new AlertDialog.Builder(this).setTitle("التحكم في الشاشة")
                .setItems(labels.toArray(new String[0]), (dialog, which) -> actions.get(which).run())
                .setNeutralButton("شاشة أخرى", (dialog, which) -> discoverCastDevices())
                .setNegativeButton("إغلاق", null).show();
            return;
        }
        discoverCastDevices();
    }

    private void showDlnaControls() {
        String target = dlnaTarget;
        List<String> labels = new ArrayList<>(java.util.Arrays.asList("تشغيل", "إيقاف مؤقت"));
        List<String> commands = new ArrayList<>(java.util.Arrays.asList("play", "pause"));
        if (dlnaCanSeek) {
            labels.add("رجوع 10 ثوانٍ"); commands.add("back");
            labels.add("تقديم 10 ثوانٍ"); commands.add("forward");
        }
        labels.add("إيقاف البث"); commands.add("stop");
        new AlertDialog.Builder(this).setTitle("التحكم في الشاشة")
            .setItems(labels.toArray(new String[0]), (dialog, which) -> castExecutor.execute(() -> {
                String command = commands.get(which);
                try {
                    AndroidCastManager.controlDlna(target, command);
                    if ("stop".equals(command)) runOnUiThread(() -> {
                        dlnaTarget = null;
                        restoreLocalPlayback();
                    });
                } catch (Exception unsupported) {
                    runOnUiThread(() -> Toast.makeText(this, "الشاشة لم تستجب للأمر أو لا تدعمه", Toast.LENGTH_SHORT).show());
                }
            }))
            .setNeutralButton("شاشة أخرى", (dialog, which) -> discoverCastDevices())
            .setNegativeButton("إغلاق", null).show();
    }

    private void discoverCastDevices() {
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
                            long position = player == null || "live".equals(currentKind) ? 0 : player.getCurrentPosition();
                            savePlaybackProgress();
                            castInProgress = true;
                            castPosition = position;
                            if (player != null) {
                                if (!castPreviewing) localVolumeBeforeCast = player.getVolume();
                                player.stop();
                            }
                            castPreviewing = false;
                            castPreviewButton.setVisibility(View.GONE);
                            castExecutor.execute(() -> AndroidCastManager.castToDevice(
                                getApplicationContext(),
                                chosen.type,
                                chosen.controlUrl,
                                currentUrl,
                                currentTitle,
                                currentKind,
                                currentUserAgent,
                                position,
                                (ok, msg) -> runOnUiThread(() -> {
                                    if (isFinishing() || isDestroyed()) return;
                                    castInProgress = false;
                                    if (ok) {
                                        castPreviewButton.setText("عرض هنا");
                                        castPreviewButton.setVisibility(View.VISIBLE);
                                        playerView.showController();
                                        dlnaTarget = "dlna".equals(chosen.type) ? chosen.controlUrl : null;
                                        dlnaCanSeek = false;
                                        String target = dlnaTarget;
                                        if (target != null && !"live".equals(currentKind)) {
                                            castExecutor.execute(() -> {
                                                boolean supportsSeek = AndroidCastManager.supportsDlnaSeek(target);
                                                runOnUiThread(() -> {
                                                    if (target.equals(dlnaTarget)) dlnaCanSeek = supportsSeek;
                                                });
                                            });
                                        }
                                    }
                                    if (!ok) restoreLocalPlayback();
                                    Toast.makeText(NativePlayerActivity.this, msg, Toast.LENGTH_LONG).show();
                                })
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

    private void savePlaybackProgress() {
        if (channelId == null || player == null || "live".equals(currentKind) || player.getDuration() <= 0) return;
        Intent result = new Intent();
        result.putExtra(EXTRA_CHANNEL_ID, channelId);
        result.putExtra(EXTRA_POSITION, player.getCurrentPosition());
        result.putExtra(EXTRA_DURATION, player.getDuration());
        setResult(RESULT_OK, result);
    }

    @Override
    public void finish() {
        savePlaybackProgress();
        super.finish();
    }

    @Override
    protected void onPause() {
        savePlaybackProgress();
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
        uiHandler.removeCallbacksAndMessages(null);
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

    private void showHudPill(String text) {
        if (hudPill == null) return;
        hudPill.setText(text);
        hudPill.setVisibility(View.VISIBLE);
        if (hideHudRunnable != null) uiHandler.removeCallbacks(hideHudRunnable);
        hideHudRunnable = () -> {
            if (hudPill != null) hudPill.setVisibility(View.GONE);
        };
        uiHandler.postDelayed(hideHudRunnable, 1200);
    }

    private void setScreenLocked(boolean locked) {
        screenLocked = locked;
        if (locked) {
            topBar.setVisibility(View.GONE);
            playerView.hideController();
            playerView.setUseController(false);
            unlockBtn.setVisibility(View.VISIBLE);
            showHudPill("🔒 تم قفل الشاشة");
        } else {
            unlockBtn.setVisibility(View.GONE);
            playerView.setUseController(true);
            playerView.showController();
            showHudPill("🔓 تم فتح القفل");
        }
    }

    private void attachTouchGestures() {
        AudioManager audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        final float[] startY = { 0f };
        final float[] startBrightness = { 0.5f };
        final int[] startVolume = { 0 };
        final boolean[] dragging = { false };
        final boolean[] isLeftSide = { false };

        GestureDetector detector = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onSingleTapConfirmed(@NonNull MotionEvent e) {
                if (screenLocked) {
                    unlockBtn.setVisibility(
                        unlockBtn.getVisibility() == View.VISIBLE ? View.GONE : View.VISIBLE
                    );
                    return true;
                }
                if (playerView.isControllerFullyVisible()) {
                    playerView.hideController();
                } else {
                    playerView.showController();
                }
                return true;
            }

            @Override
            public boolean onDoubleTap(@NonNull MotionEvent e) {
                if (screenLocked || player == null || "live".equals(currentKind)) return false;
                boolean physicalLeft = e.getX() < (playerView.getWidth() / 2f);
                long cur = player.getCurrentPosition();
                long dur = player.getDuration();
                if (physicalLeft) {
                    long target = Math.max(0L, cur - SEEK_INCREMENT_MS);
                    player.seekTo(target);
                    showHudPill("⏪ -10s");
                } else {
                    long target = dur > 0 ? Math.min(dur, cur + SEEK_INCREMENT_MS) : cur + SEEK_INCREMENT_MS;
                    player.seekTo(target);
                    showHudPill("⏩ +10s");
                }
                return true;
            }
        });

        playerView.setOnTouchListener((v, event) -> {
            if (isInPipModeNow()) return false;
            detector.onTouchEvent(event);
            if (screenLocked) return true;

            int action = event.getActionMasked();
            if (action == MotionEvent.ACTION_DOWN) {
                startY[0] = event.getY();
                dragging[0] = false;
                isLeftSide[0] = event.getX() < (v.getWidth() / 2f);
                float curBr = getWindow().getAttributes().screenBrightness;
                startBrightness[0] = curBr < 0f ? 0.5f : curBr;
                if (audioManager != null) {
                    startVolume[0] = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
                }
            } else if (action == MotionEvent.ACTION_MOVE) {
                float dy = startY[0] - event.getY();
                int height = Math.max(1, v.getHeight());
                if (!dragging[0] && Math.abs(dy) > dp(24)) {
                    dragging[0] = true;
                }
                if (dragging[0]) {
                    float delta = dy / (height * 0.65f);
                    if (isLeftSide[0]) {
                        float nextBr = Math.max(0.05f, Math.min(1f, startBrightness[0] + delta));
                        WindowManager.LayoutParams lp = getWindow().getAttributes();
                        lp.screenBrightness = nextBr;
                        getWindow().setAttributes(lp);
                        showHudPill("☀ " + Math.round(nextBr * 100) + "%");
                    } else if (audioManager != null) {
                        int maxVol = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
                        int nextVol = Math.max(0, Math.min(maxVol, Math.round(startVolume[0] + delta * maxVol)));
                        audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, nextVol, 0);
                        showHudPill("🔊 " + Math.round((nextVol * 100f) / maxVol) + "%");
                    }
                    return true;
                }
            } else if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
                if (dragging[0]) {
                    dragging[0] = false;
                    return true;
                }
            }
            return true;
        });
    }

    private void showSleepTimerDialog() {
        final int[] options = new int[] { 0, 15, 30, 45, 60 };
        String[] labels = new String[] {
            "إيقاف المؤقت" + (sleepTimerMinutes == 0 ? " ✓" : ""),
            "15 دقيقة" + (sleepTimerMinutes == 15 ? " ✓" : ""),
            "30 دقيقة" + (sleepTimerMinutes == 30 ? " ✓" : ""),
            "45 دقيقة" + (sleepTimerMinutes == 45 ? " ✓" : ""),
            "60 دقيقة" + (sleepTimerMinutes == 60 ? " ✓" : "")
        };
        new AlertDialog.Builder(this)
            .setTitle("مؤقت النوم (Sleep Timer)")
            .setItems(labels, (dialog, which) -> {
                if (sleepTimerRunnable != null) {
                    uiHandler.removeCallbacks(sleepTimerRunnable);
                    sleepTimerRunnable = null;
                }
                sleepTimerMinutes = options[which];
                if (sleepTimerMinutes == 0) {
                    showHudPill("⏱ تم إلغاء مؤقت النوم");
                } else {
                    showHudPill("⏱ سيغلق البث بعد " + sleepTimerMinutes + " دقيقة");
                    sleepTimerRunnable = () -> {
                        if (player != null) player.pause();
                        Toast.makeText(this, "انتهى مؤقت النوم — تم إيقاف البث", Toast.LENGTH_LONG).show();
                        finish();
                    };
                    uiHandler.postDelayed(sleepTimerRunnable, sleepTimerMinutes * 60_000L);
                }
            })
            .setNegativeButton("إغلاق", null)
            .show();
    }

    private void showTracksDialog() {
        if (player == null || trackSelector == null) return;
        String[] categories = new String[] { "جودة الفيديو (Quality)", "لغة الصوت (Audio)", "الترجمة (Subtitles)" };
        new AlertDialog.Builder(this)
            .setTitle("إعدادات البث والمسارات")
            .setItems(categories, (d, which) -> {
                if (which == 0) showTrackPickerForType(C.TRACK_TYPE_VIDEO, "جودة الفيديو");
                else if (which == 1) showTrackPickerForType(C.TRACK_TYPE_AUDIO, "لغة الصوت");
                else showTrackPickerForType(C.TRACK_TYPE_TEXT, "الترجمة");
            })
            .setNegativeButton("إغلاق", null)
            .show();
    }

    private void showTrackPickerForType(int trackType, String dialogTitle) {
        if (player == null || trackSelector == null) return;
        Tracks tracks = player.getCurrentTracks();
        List<String> labels = new ArrayList<>();
        List<Tracks.Group> groups = new ArrayList<>();
        List<Integer> trackIndices = new ArrayList<>();

        labels.add(trackType == C.TRACK_TYPE_TEXT ? "إيقاف الترجمة (Off)" : "تلقائي (Auto)");
        groups.add(null);
        trackIndices.add(-1);

        for (Tracks.Group group : tracks.getGroups()) {
            if (group.getType() != trackType) continue;
            for (int i = 0; i < group.length; i++) {
                if (!group.isTrackSupported(i)) continue;
                Format fmt = group.getTrackFormat(i);
                String label;
                if (trackType == C.TRACK_TYPE_VIDEO) {
                    String res = fmt.height > 0 ? (fmt.height + "p") : "Video";
                    String kbps = fmt.bitrate > 0 ? (" • " + (fmt.bitrate / 1000) + " kbps") : "";
                    label = res + kbps;
                } else {
                    String lang = fmt.language != null ? fmt.language.toUpperCase() : "Track " + (labels.size());
                    label = (fmt.label != null && !fmt.label.isEmpty()) ? (fmt.label + " (" + lang + ")") : lang;
                }
                if (group.isTrackSelected(i)) label += " ✓";
                labels.add(label);
                groups.add(group);
                trackIndices.add(i);
            }
        }

        new AlertDialog.Builder(this)
            .setTitle(dialogTitle)
            .setItems(labels.toArray(new String[0]), (dialog, which) -> {
                DefaultTrackSelector.Parameters.Builder builder = trackSelector.buildUponParameters();
                if (which == 0) {
                    builder.clearOverridesOfType(trackType);
                    builder.setTrackTypeDisabled(trackType, trackType == C.TRACK_TYPE_TEXT);
                } else {
                    Tracks.Group chosenGroup = groups.get(which);
                    int idx = trackIndices.get(which);
                    builder.setTrackTypeDisabled(trackType, false);
                    builder.setOverrideForType(new TrackSelectionOverride(chosenGroup.getMediaTrackGroup(), idx));
                }
                trackSelector.setParameters(builder);
                showHudPill(labels.get(which).replace(" ✓", ""));
            })
            .setNegativeButton("إلغاء", null)
            .show();
    }

    private void updateStatsBadge(VideoSize vs) {
        if (statsBadge == null || vs == null || vs.height <= 0) return;
        String res = vs.height >= 2000 ? "4K"
            : vs.height >= 1400 ? "2K"
            : vs.height >= 1000 ? "1080p"
            : vs.height >= 700 ? "720p"
            : (vs.height + "p");
        String fpsText = "";
        if (player != null && player.getVideoFormat() != null && player.getVideoFormat().frameRate > 0) {
            fpsText = " • " + Math.round(player.getVideoFormat().frameRate) + "fps";
        }
        statsBadge.setText(res + fpsText);
        statsBadge.setVisibility(View.VISIBLE);
    }

    private void switchToQueueIndex(int index) {
        if (channelQueue.isEmpty() || index < 0 || index >= channelQueue.size()) return;
        savePlaybackProgress();
        currentQueueIndex = index;
        QueueEntry entry = channelQueue.get(index);
        currentUrl = entry.url;
        currentTitle = entry.name;
        currentKind = entry.kind;
        channelId = entry.id;
        initialPosition = 0;
        retryAttempts = 0;
        if (titleView != null) titleView.setText(currentTitle);
        if (statsBadge != null) statsBadge.setVisibility(View.GONE);
        showHudPill("📺 " + currentTitle);
        if (player != null) {
            setPlaybackItem(currentUrl, 0);
            updateSeekButtons();
            player.prepare();
            player.setPlayWhenReady(true);
        }
    }

    private void showChannelZapperDialog() {
        if (channelQueue.isEmpty()) return;
        String[] labels = new String[channelQueue.size()];
        for (int i = 0; i < channelQueue.size(); i++) {
            QueueEntry e = channelQueue.get(i);
            labels[i] = (i == currentQueueIndex ? "▶ " : "") + (i + 1) + ". " + e.name;
        }
        new AlertDialog.Builder(this)
            .setTitle("series".equals(currentKind) ? "حلقات المسلسل" : "تبديل سريع للقنوات (" + channelQueue.size() + ")")
            .setSingleChoiceItems(labels, currentQueueIndex, (dialog, which) -> {
                dialog.dismiss();
                if (which != currentQueueIndex) {
                    switchToQueueIndex(which);
                }
            })
            .setNegativeButton("إغلاق", null)
            .show();
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (channelQueue.size() > 1 && !screenLocked) {
            if (keyCode == KeyEvent.KEYCODE_CHANNEL_UP
                || (keyCode == KeyEvent.KEYCODE_DPAD_UP && !playerView.isControllerFullyVisible())) {
                int nextIdx = (currentQueueIndex + 1) % channelQueue.size();
                switchToQueueIndex(nextIdx);
                return true;
            }
            if (keyCode == KeyEvent.KEYCODE_CHANNEL_DOWN
                || (keyCode == KeyEvent.KEYCODE_DPAD_DOWN && !playerView.isControllerFullyVisible())) {
                int prevIdx = (currentQueueIndex - 1 + channelQueue.size()) % channelQueue.size();
                switchToQueueIndex(prevIdx);
                return true;
            }
        }
        return super.onKeyDown(keyCode, event);
    }
}
