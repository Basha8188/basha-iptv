package com.bashasoftware.iptv;

import android.content.Context;
import android.net.wifi.WifiManager;
import android.os.Handler;
import android.os.Looper;

import androidx.annotation.NonNull;
import androidx.mediarouter.media.MediaRouteSelector;
import androidx.mediarouter.media.MediaRouter;

import com.google.android.gms.cast.CastMediaControlIntent;
import com.google.android.gms.cast.MediaInfo;
import com.google.android.gms.cast.MediaLoadRequestData;
import com.google.android.gms.cast.MediaMetadata;
import com.google.android.gms.cast.framework.CastContext;
import com.google.android.gms.cast.framework.CastSession;
import com.google.android.gms.cast.framework.SessionManager;
import com.google.android.gms.cast.framework.SessionManagerListener;
import com.google.android.gms.cast.framework.media.RemoteMediaClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.MulticastSocket;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 100% In-App Native Android Smart TV Casting Manager:
 * 1. Google Cast SDK + MediaRouter (Chromecast, Android TV, Google TV, Xiaomi/Sony/TCL TVs)
 * 2. Wi-Fi-bound SSDP / UPnP / DLNA discovery & AVTransport casting (Samsung Tizen, LG webOS, etc.)
 * Zero external apps required — everything runs natively inside Basha IPTV.
 */
public class AndroidCastManager {

    public static class TvDevice {
        public final String id;
        public final String name;
        public final String manufacturer;
        public final String host;
        public final String controlUrl;
        public final String type; // "cast" or "dlna"

        public TvDevice(String id, String name, String manufacturer, String host, String controlUrl, String type) {
            this.id = id;
            this.name = name;
            this.manufacturer = manufacturer;
            this.host = host;
            this.controlUrl = controlUrl;
            this.type = type;
        }
    }

    public interface CastCallback {
        void onResult(boolean ok, String message);
    }

    private static final Handler MAIN_HANDLER = new Handler(Looper.getMainLooper());
    private static MediaRouter.Callback activeScanCallback;
    private static boolean castDiscoveryStarted = false;

    /**
     * Starts passive/active MediaRouter scanning for Google Cast / Android TV devices on Wi-Fi.
     * Safe to call on MainActivity.onStart() — never crashes on devices without Google Play Services.
     */
    public static void startGoogleCastDiscovery(Context context) {
        MAIN_HANDLER.post(() -> {
            try {
                Context appCtx = context.getApplicationContext();
                // Initialize CastContext early so MediaRouter registers Google Cast routes
                CastContext.getSharedInstance(appCtx);

                MediaRouter router = MediaRouter.getInstance(appCtx);
                MediaRouteSelector selector = new MediaRouteSelector.Builder()
                    .addControlCategory(
                        CastMediaControlIntent.categoryForCast(
                            CastMediaControlIntent.DEFAULT_MEDIA_RECEIVER_APPLICATION_ID
                        )
                    )
                    .build();

                if (activeScanCallback != null) {
                    try { router.removeCallback(activeScanCallback); } catch (Exception ignored) {}
                }
                activeScanCallback = new MediaRouter.Callback() {};
                router.addCallback(selector, activeScanCallback, MediaRouter.CALLBACK_FLAG_PERFORM_ACTIVE_SCAN);
                castDiscoveryStarted = true;
            } catch (Throwable ignored) {
                // Device may not have Google Play Services; DLNA still works
            }
        });
    }

    /**
     * Discovers BOTH Google Cast / Android TV devices AND Wi-Fi DLNA Smart TVs (Samsung/LG)
     * into one unified in-app list. Must be called from a background thread.
     */
    public static List<TvDevice> discoverAllTvs(Context context) {
        Context appCtx = context.getApplicationContext();
        if (!castDiscoveryStarted) {
            startGoogleCastDiscovery(appCtx);
        } else {
            // Trigger fresh active scan
            startGoogleCastDiscovery(appCtx);
        }

        // Run Wi-Fi-bound DLNA discovery (takes ~2.3s, which also gives MediaRouter time to find Cast devices)
        List<TvDevice> dlnaList = discoverDlnaTvs(appCtx);

        // Collect discovered Google Cast / Android TV routes on main thread
        List<TvDevice> castList = collectGoogleCastDevices(appCtx);

        List<TvDevice> combined = new ArrayList<>();
        combined.addAll(castList);
        combined.addAll(dlnaList);
        return combined;
    }

    private static List<TvDevice> collectGoogleCastDevices(Context appCtx) {
        List<TvDevice> result = new ArrayList<>();
        CountDownLatch latch = new CountDownLatch(1);
        MAIN_HANDLER.post(() -> {
            try {
                MediaRouter router = MediaRouter.getInstance(appCtx);
                MediaRouteSelector selector = new MediaRouteSelector.Builder()
                    .addControlCategory(
                        CastMediaControlIntent.categoryForCast(
                            CastMediaControlIntent.DEFAULT_MEDIA_RECEIVER_APPLICATION_ID
                        )
                    )
                    .build();

                for (MediaRouter.RouteInfo route : router.getRoutes()) {
                    if (!route.isDefault() && route.isEnabled() && route.matchesSelector(selector)) {
                        String desc = route.getDescription();
                        String manufacturer = (desc != null && !desc.isEmpty()) ? desc : "Google Cast / Android TV";
                        result.add(new TvDevice(
                            route.getId(),
                            route.getName(),
                            manufacturer,
                            "Google Cast",
                            route.getId(),
                            "cast"
                        ));
                    }
                }
            } catch (Throwable ignored) {
                // ignore if Play Services unavailable
            } finally {
                latch.countDown();
            }
        });
        try {
            latch.await(2, TimeUnit.SECONDS);
        } catch (InterruptedException ignored) {}
        return result;
    }

    /**
     * Casts directly to either a Google Cast / Android TV device or a DLNA Smart TV — 100% in-app.
     */
    public static void castToDevice(
        Context context,
        String type,
        String targetIdOrControlUrl,
        String streamUrl,
        String title,
        CastCallback callback
    ) {
        if ("cast".equalsIgnoreCase(type)) {
            castToGoogleCast(context.getApplicationContext(), targetIdOrControlUrl, streamUrl, title, callback);
        } else {
            try {
                castToDlna(targetIdOrControlUrl, streamUrl, title);
                callback.onResult(true, "تم إرسال البث للشاشة بنجاح!");
            } catch (Exception e) {
                callback.onResult(false, e.getMessage() != null ? e.getMessage() : "تعذر الاتصال بالشاشة");
            }
        }
    }

    private static void castToGoogleCast(
        Context appCtx,
        String routeId,
        String streamUrl,
        String title,
        CastCallback callback
    ) {
        MAIN_HANDLER.post(() -> {
            try {
                CastContext castContext = CastContext.getSharedInstance(appCtx);
                SessionManager sessionManager = castContext.getSessionManager();
                MediaRouter router = MediaRouter.getInstance(appCtx);

                MediaRouter.RouteInfo targetRoute = null;
                for (MediaRouter.RouteInfo r : router.getRoutes()) {
                    if (routeId.equals(r.getId())) {
                        targetRoute = r;
                        break;
                    }
                }
                if (targetRoute == null) {
                    callback.onResult(false, "لم تعد الشاشة متصلة بالشبكة — أعد البحث.");
                    return;
                }

                CastSession existing = sessionManager.getCurrentCastSession();
                if (existing != null && existing.isConnected() && router.getSelectedRoute().getId().equals(routeId)) {
                    loadMediaOnCastSession(existing, streamUrl, title, callback);
                    return;
                }

                AtomicBoolean finished = new AtomicBoolean(false);
                final SessionManagerListener<CastSession>[] listenerHolder = new SessionManagerListener[1];

                Runnable timeoutTask = () -> {
                    if (finished.compareAndSet(false, true)) {
                        try { sessionManager.removeSessionManagerListener(listenerHolder[0], CastSession.class); } catch (Exception ignored) {}
                        callback.onResult(false, "انتهت مهلة الاتصال بالشاشة — تأكد أنها على نفس الواي فاي.");
                    }
                };
                MAIN_HANDLER.postDelayed(timeoutTask, 12000);

                listenerHolder[0] = new SessionManagerListener<CastSession>() {
                    @Override public void onSessionStarting(@NonNull CastSession s) {}
                    @Override public void onSessionStarted(@NonNull CastSession session, @NonNull String sessionId) {
                        if (finished.compareAndSet(false, true)) {
                            MAIN_HANDLER.removeCallbacks(timeoutTask);
                            sessionManager.removeSessionManagerListener(this, CastSession.class);
                            loadMediaOnCastSession(session, streamUrl, title, callback);
                        }
                    }
                    @Override public void onSessionStartFailed(@NonNull CastSession s, int error) {
                        if (finished.compareAndSet(false, true)) {
                            MAIN_HANDLER.removeCallbacks(timeoutTask);
                            sessionManager.removeSessionManagerListener(this, CastSession.class);
                            callback.onResult(false, "فشل الاتصال بالشاشة (كود " + error + ")");
                        }
                    }
                    @Override public void onSessionEnding(@NonNull CastSession s) {}
                    @Override public void onSessionEnded(@NonNull CastSession s, int error) {}
                    @Override public void onSessionResuming(@NonNull CastSession s, @NonNull String id) {}
                    @Override public void onSessionResumed(@NonNull CastSession session, boolean wasSuspended) {
                        if (finished.compareAndSet(false, true)) {
                            MAIN_HANDLER.removeCallbacks(timeoutTask);
                            sessionManager.removeSessionManagerListener(this, CastSession.class);
                            loadMediaOnCastSession(session, streamUrl, title, callback);
                        }
                    }
                    @Override public void onSessionResumeFailed(@NonNull CastSession s, int error) {}
                    @Override public void onSessionSuspended(@NonNull CastSession s, int reason) {}
                };

                sessionManager.addSessionManagerListener(listenerHolder[0], CastSession.class);
                router.selectRoute(targetRoute);
            } catch (Throwable e) {
                callback.onResult(false, "تعذر بدء Google Cast: " + e.getMessage());
            }
        });
    }

    private static void loadMediaOnCastSession(
        CastSession session,
        String streamUrl,
        String title,
        CastCallback callback
    ) {
        try {
            RemoteMediaClient client = session.getRemoteMediaClient();
            if (client == null) {
                callback.onResult(false, "مشغّل الشاشة غير جاهز حالياً.");
                return;
            }
            MediaMetadata metadata = new MediaMetadata(MediaMetadata.MEDIA_TYPE_MOVIE);
            metadata.putString(MediaMetadata.KEY_TITLE, (title != null && !title.isEmpty()) ? title : "Basha IPTV");

            String mime = guessCastMimeType(streamUrl);
            boolean isLive = streamUrl != null && (streamUrl.toLowerCase().contains(".m3u8") || streamUrl.toLowerCase().endsWith(".ts"));
            MediaInfo mediaInfo = new MediaInfo.Builder(streamUrl)
                .setStreamType(isLive ? MediaInfo.STREAM_TYPE_LIVE : MediaInfo.STREAM_TYPE_BUFFERED)
                .setContentType(mime)
                .setMetadata(metadata)
                .build();

            MediaLoadRequestData req = new MediaLoadRequestData.Builder()
                .setMediaInfo(mediaInfo)
                .setAutoplay(true)
                .build();

            client.load(req);
            callback.onResult(true, "تم تشغيل \"" + title + "\" على الشاشة بنجاح!");
        } catch (Throwable e) {
            callback.onResult(false, "تعذر تحميل البث على الشاشة: " + e.getMessage());
        }
    }

    public static void disconnectCast(Context context) {
        MAIN_HANDLER.post(() -> {
            try {
                CastContext.getSharedInstance(context.getApplicationContext())
                    .getSessionManager()
                    .endCurrentSession(true);
            } catch (Throwable ignored) {}
        });
    }

    private static NetworkInterface findWifiNetworkInterface() {
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            if (ifaces == null) return null;
            NetworkInterface fallback = null;
            for (NetworkInterface ni : Collections.list(ifaces)) {
                if (!ni.isUp() || ni.isLoopback() || !ni.supportsMulticast()) continue;
                boolean hasIpv4 = false;
                for (InetAddress addr : Collections.list(ni.getInetAddresses())) {
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress()) {
                        hasIpv4 = true;
                        break;
                    }
                }
                if (!hasIpv4) continue;
                String name = ni.getName().toLowerCase();
                if (name.startsWith("wlan") || name.startsWith("wifi") || name.startsWith("eth")) {
                    return ni;
                }
                if (fallback == null) fallback = ni;
            }
            return fallback;
        } catch (Exception ignored) {
            return null;
        }
    }

    public static List<TvDevice> discoverDlnaTvs(Context context) {
        Map<String, String> locationUrls = new LinkedHashMap<>();
        WifiManager.MulticastLock multicastLock = null;
        MulticastSocket socket = null;

        try {
            WifiManager wifi = (WifiManager) context.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wifi != null) {
                multicastLock = wifi.createMulticastLock("basha_iptv_ssdp");
                multicastLock.setReferenceCounted(true);
                multicastLock.acquire();
            }

            socket = new MulticastSocket();
            socket.setReuseAddress(true);
            socket.setSoTimeout(400);
            socket.setTimeToLive(4);

            NetworkInterface wifiIface = findWifiNetworkInterface();
            if (wifiIface != null) {
                try { socket.setNetworkInterface(wifiIface); } catch (Exception ignored) {}
            }

            InetAddress group = InetAddress.getByName("239.255.255.250");
            String[] searchTargets = new String[] {
                "urn:schemas-upnp-org:service:AVTransport:1",
                "urn:schemas-upnp-org:device:MediaRenderer:1",
                "ssdp:all"
            };

            // Send twice (UDP multicast can drop first packet on busy Wi-Fi routers)
            for (int round = 0; round < 2; round++) {
                for (String st : searchTargets) {
                    String msg = "M-SEARCH * HTTP/1.1\r\n"
                        + "HOST: 239.255.255.250:1900\r\n"
                        + "MAN: \"ssdp:discover\"\r\n"
                        + "MX: 2\r\n"
                        + "ST: " + st + "\r\n\r\n";
                    byte[] data = msg.getBytes(StandardCharsets.UTF_8);
                    DatagramPacket packet = new DatagramPacket(data, data.length, group, 1900);
                    socket.send(packet);
                }
                if (round == 0) {
                    try { Thread.sleep(150); } catch (InterruptedException ignored) {}
                }
            }

            long deadline = System.currentTimeMillis() + 2200;
            byte[] buf = new byte[4096];
            Pattern locPattern = Pattern.compile("(?im)^LOCATION\\s*:\\s*(.+)$");

            while (System.currentTimeMillis() < deadline) {
                try {
                    DatagramPacket resp = new DatagramPacket(buf, buf.length);
                    socket.receive(resp);
                    String text = new String(resp.getData(), 0, resp.getLength(), StandardCharsets.UTF_8);
                    Matcher m = locPattern.matcher(text);
                    if (m.find()) {
                        String loc = m.group(1).trim();
                        if (!loc.isEmpty()) {
                            locationUrls.put(loc, resp.getAddress().getHostAddress());
                        }
                    }
                } catch (SocketTimeoutException ignored) {
                    // continue until deadline
                }
            }
        } catch (Exception ignored) {
            // return whatever we found
        } finally {
            if (socket != null) {
                try { socket.close(); } catch (Exception ignored) {}
            }
            if (multicastLock != null && multicastLock.isHeld()) {
                try { multicastLock.release(); } catch (Exception ignored) {}
            }
        }

        List<TvDevice> devices = new ArrayList<>();
        Map<String, Boolean> seenControlUrls = new LinkedHashMap<>();

        for (Map.Entry<String, String> entry : locationUrls.entrySet()) {
            TvDevice dev = parseDeviceDescription(entry.getKey(), entry.getValue());
            if (dev != null && !seenControlUrls.containsKey(dev.controlUrl)) {
                seenControlUrls.put(dev.controlUrl, true);
                devices.add(dev);
            }
        }
        return devices;
    }

    public static String toJson(List<TvDevice> devices) {
        JSONArray arr = new JSONArray();
        for (TvDevice d : devices) {
            try {
                JSONObject o = new JSONObject();
                o.put("id", d.id);
                o.put("name", d.name);
                o.put("manufacturer", d.manufacturer);
                o.put("host", d.host);
                o.put("controlUrl", d.controlUrl);
                o.put("type", d.type);
                arr.put(o);
            } catch (Exception ignored) {}
        }
        return arr.toString();
    }

    private static TvDevice parseDeviceDescription(String locationUrl, String fallbackHost) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(locationUrl);
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(1400);
            conn.setReadTimeout(1400);
            conn.setRequestMethod("GET");
            if (conn.getResponseCode() != 200) return null;

            String xml = readStream(conn.getInputStream());
            if (xml == null || !xml.contains("AVTransport")) return null;

            String name = extractXmlTag(xml, "friendlyName");
            if (name == null || name.isEmpty()) name = "Smart TV (" + fallbackHost + ")";
            String manufacturer = extractXmlTag(xml, "manufacturer");
            if (manufacturer == null || manufacturer.isEmpty()) manufacturer = "DLNA Smart TV";

            String controlPath = extractAvTransportControlUrl(xml);
            if (controlPath == null || controlPath.isEmpty()) return null;

            String resolvedControlUrl = new URL(url, controlPath).toString();
            String host = url.getHost() != null ? url.getHost() : fallbackHost;
            return new TvDevice(resolvedControlUrl, name, manufacturer, host, resolvedControlUrl, "dlna");
        } catch (Exception ignored) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String extractXmlTag(String xml, String tag) {
        Pattern p = Pattern.compile("<" + tag + "[^>]*>([^<]+)</" + tag + ">", Pattern.CASE_INSENSITIVE);
        Matcher m = p.matcher(xml);
        return m.find() ? m.group(1).trim() : null;
    }

    private static String extractAvTransportControlUrl(String xml) {
        Pattern servicePattern = Pattern.compile("<service>([\\s\\S]*?)</service>", Pattern.CASE_INSENSITIVE);
        Matcher sm = servicePattern.matcher(xml);
        while (sm.find()) {
            String block = sm.group(1);
            if (block.contains("AVTransport")) {
                String ctrl = extractXmlTag(block, "controlURL");
                if (ctrl != null && !ctrl.isEmpty()) return ctrl;
            }
        }
        return null;
    }

    public static void castToDlna(String controlUrl, String streamUrl, String title) throws Exception {
        String safeTitle = escapeXml(title != null && !title.isEmpty() ? title : "Basha IPTV");
        String safeUrl = escapeXml(streamUrl);
        String mime = guessMimeType(streamUrl);

        String didl = "<DIDL-Lite xmlns=\"urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/\" "
            + "xmlns:dc=\"http://purl.org/dc/elements/1.1/\" "
            + "xmlns:upnp=\"urn:schemas-upnp-org:metadata-1-0/upnp/\">"
            + "<item id=\"0\" parentID=\"-1\" restricted=\"1\">"
            + "<dc:title>" + safeTitle + "</dc:title>"
            + "<upnp:class>object.item.videoItem</upnp:class>"
            + "<res protocolInfo=\"http-get:*:" + mime + ":*\">" + safeUrl + "</res>"
            + "</item></DIDL-Lite>";

        String setUriBody = "<?xml version=\"1.0\" encoding=\"utf-8\"?>"
            + "<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" "
            + "s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\">"
            + "<s:Body>"
            + "<u:SetAVTransportURI xmlns:u=\"urn:schemas-upnp-org:service:AVTransport:1\">"
            + "<InstanceID>0</InstanceID>"
            + "<CurrentURI>" + safeUrl + "</CurrentURI>"
            + "<CurrentURIMetaData>" + escapeXml(didl) + "</CurrentURIMetaData>"
            + "</u:SetAVTransportURI>"
            + "</s:Body></s:Envelope>";

        sendSoapAction(controlUrl, "\"urn:schemas-upnp-org:service:AVTransport:1#SetAVTransportURI\"", setUriBody);

        String playBody = "<?xml version=\"1.0\" encoding=\"utf-8\"?>"
            + "<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" "
            + "s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\">"
            + "<s:Body>"
            + "<u:Play xmlns:u=\"urn:schemas-upnp-org:service:AVTransport:1\">"
            + "<InstanceID>0</InstanceID>"
            + "<Speed>1</Speed>"
            + "</u:Play>"
            + "</s:Body></s:Envelope>";

        sendSoapAction(controlUrl, "\"urn:schemas-upnp-org:service:AVTransport:1#Play\"", playBody);
    }

    private static void sendSoapAction(String controlUrl, String soapAction, String body) throws Exception {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(controlUrl);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(5000);
            conn.setReadTimeout(5000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "text/xml; charset=\"utf-8\"");
            conn.setRequestProperty("SOAPACTION", soapAction);

            byte[] out = body.getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(out);
            }
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                throw new Exception("رفضت الشاشة أمر البث (HTTP " + code + ")");
            }
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String guessCastMimeType(String url) {
        if (url == null) return "application/x-mpegurl";
        String lower = url.toLowerCase();
        if (lower.contains(".m3u8")) return "application/x-mpegurl";
        if (lower.endsWith(".ts")) return "video/mp2t";
        if (lower.contains(".mp4")) return "video/mp4";
        if (lower.contains(".mkv")) return "video/x-matroska";
        return "application/x-mpegurl";
    }

    private static String guessMimeType(String url) {
        if (url == null) return "video/*";
        String lower = url.toLowerCase();
        if (lower.contains(".m3u8")) return "application/x-mpegurl";
        if (lower.endsWith(".ts")) return "video/mp2t";
        if (lower.contains(".mp4")) return "video/mp4";
        if (lower.contains(".mkv")) return "video/x-matroska";
        return "video/*";
    }

    private static String escapeXml(String s) {
        if (s == null) return "";
        return s.replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace("\"", "&quot;")
            .replace("'", "&apos;");
    }

    private static String readStream(InputStream is) throws Exception {
        StringBuilder sb = new StringBuilder();
        try (BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            String line;
            while ((line = br.readLine()) != null) {
                sb.append(line).append('\n');
            }
        }
        return sb.toString();
    }
}
