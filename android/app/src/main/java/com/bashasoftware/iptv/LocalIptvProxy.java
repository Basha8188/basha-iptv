package com.bashasoftware.iptv;

import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.InetSocketAddress;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import android.util.Base64;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Lightweight embedded HTTP proxy running on 127.0.0.1:45891 inside the Android app.
 * Solves Android WebView CORS restrictions, IPTV User-Agent blocks, HTTP 302 redirects,
 * and rewrites HLS (.m3u8) playlists so HLS.js, MPEG-TS.js, and HTML5 <video> play smoothly.
 */
public class LocalIptvProxy {
    public static final int PORT = 45891;
    private static volatile boolean running = false;
    private static ServerSocket serverSocket;
    private static ExecutorService pool;
    private static ServerSocket castSocket;
    private static final byte[] CAST_KEY = new byte[32];
    private static final Pattern HLS_URI = Pattern.compile("URI=\"([^\"]+)\"");
    private static final int MAX_PLAYLIST_BYTES = 4 * 1024 * 1024;
    private static final ExecutorService CAST_POOL = new ThreadPoolExecutor(
        4, 16, 30, TimeUnit.SECONDS, new ArrayBlockingQueue<>(16)
    );

    static {
        new SecureRandom().nextBytes(CAST_KEY);
    }

    public static synchronized String createCastUrl(InetAddress localAddress, String target, String ua) throws Exception {
        URL url = new URL(target);
        requireHttp(url);
        if (ua == null || ua.isEmpty()) ua = "BashaIPTV/1.0 (SmartTV; Android TV)";
        if (localAddress == null) throw new IllegalStateException("Wi-Fi / Ethernet address unavailable");
        if (castSocket == null || !castSocket.getInetAddress().equals(localAddress)) {
            if (castSocket != null) castSocket.close();
            ServerSocket listener = new ServerSocket();
            listener.bind(new InetSocketAddress(localAddress, 0), 32);
            castSocket = listener;
            new Thread(() -> {
                while (!listener.isClosed()) {
                    try {
                        Socket client = listener.accept();
                        try {
                            CAST_POOL.execute(() -> handleClient(client, true));
                        } catch (java.util.concurrent.RejectedExecutionException busy) {
                            client.close();
                        }
                    } catch (java.io.IOException closed) {
                        break;
                    }
                }
            }, "basha-cast-relay").start();
        }
        String base = "http://" + localAddress.getHostAddress() + ":" + castSocket.getLocalPort() + "/media";
        return castResourceUrl(base, url, ua, System.currentTimeMillis() + TimeUnit.HOURS.toMillis(12));
    }

    private static String signature(String target, String ua, long expiry) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(CAST_KEY, "HmacSHA256"));
        return Base64.encodeToString(mac.doFinal((expiry + "\n" + ua + "\n" + target)
            .getBytes(StandardCharsets.UTF_8)), Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
    }

    private static String castResourceUrl(String base, URL target, String ua, long expires) throws Exception {
        requireHttp(target);
        String targetText = target.toExternalForm();
        return base + "?url=" + URLEncoder.encode(targetText, "UTF-8")
            + "&ua=" + URLEncoder.encode(ua, "UTF-8") + "&expires=" + expires
            + "&sig=" + signature(targetText, ua, expires);
    }

    private static void requireHttp(URL url) {
        if ((!url.getProtocol().equals("http") && !url.getProtocol().equals("https")) || url.getHost().isEmpty()) {
            throw new IllegalArgumentException("Unsupported media URL");
        }
    }

    public static synchronized void start() {
        if (running) return;
        running = true;
        pool = Executors.newCachedThreadPool();
        pool.execute(() -> {
            try {
                serverSocket = new ServerSocket(PORT, 50, InetAddress.getByName("127.0.0.1"));
                while (running) {
                    Socket client = serverSocket.accept();
                    pool.execute(() -> handleClient(client, false));
                }
            } catch (Exception ignored) {
                running = false;
            }
        });
    }

    public static synchronized void stop() {
        running = false;
        try {
            if (serverSocket != null) serverSocket.close();
            if (pool != null) pool.shutdownNow();
        } catch (Exception ignored) {}
    }

    private static void handleClient(Socket socket, boolean castRelay) {
        HttpURLConnection connection = null;
        try (Socket managedSocket = socket) {
            socket.setSoTimeout(30000);
            BufferedReader reader = new BufferedReader(
                new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8)
            );
            OutputStream out = socket.getOutputStream();

            String requestLine = reader.readLine();
            if (requestLine == null || requestLine.isEmpty()) {
                socket.close();
                return;
            }

            String[] parts = requestLine.split(" ");
            String method = parts.length > 0 ? parts[0] : "GET";
            String pathAndQuery = parts.length > 1 ? parts[1] : "/";

            Map<String, String> reqHeaders = new HashMap<>();
            String line;
            while ((line = reader.readLine()) != null && !line.isEmpty()) {
                int colon = line.indexOf(':');
                if (colon > 0) {
                    reqHeaders.put(
                        line.substring(0, colon).trim().toLowerCase(),
                        line.substring(colon + 1).trim()
                    );
                }
            }

            if ("OPTIONS".equalsIgnoreCase(method)) {
                String corsResp = "HTTP/1.1 204 No Content\r\n" +
                    "Access-Control-Allow-Origin: *\r\n" +
                    "Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n" +
                    "Access-Control-Allow-Headers: *\r\n" +
                    "Connection: close\r\n\r\n";
                out.write(corsResp.getBytes(StandardCharsets.UTF_8));
                out.flush();
                socket.close();
                return;
            }

            if (!"GET".equals(method) && !"HEAD".equals(method)) {
                sendSimple(out, 405, "text/plain", "Method not allowed");
                return;
            }
            String requestPath = pathAndQuery.split("\\?", 2)[0];
            if (!requestPath.equals(castRelay ? "/media" : "/proxy")) {
                sendSimple(out, 200, "text/plain", "Basha IPTV Android Proxy OK");
                socket.close();
                return;
            }

            Map<String, String> query = parseQuery(pathAndQuery);
            String targetUrl = query.get("url");
            String customUa = query.get("ua");
            if (customUa == null || customUa.isEmpty()) {
                customUa = "BashaIPTV/1.0 (SmartTV; Android TV)";
            }

            if (targetUrl == null || targetUrl.isEmpty()) {
                sendSimple(out, 400, "application/json", "{\"error\":\"Missing url\"}");
                socket.close();
                return;
            }

            long expires = 0;
            String relayBase = null;
            if (castRelay) {
                try {
                    expires = Long.parseLong(query.getOrDefault("expires", "0"));
                    byte[] provided = query.getOrDefault("sig", "").getBytes(StandardCharsets.US_ASCII);
                    byte[] expected = signature(targetUrl, customUa, expires).getBytes(StandardCharsets.US_ASCII);
                    if (expires < System.currentTimeMillis() || !MessageDigest.isEqual(provided, expected)) {
                        sendSimple(out, 403, "text/plain", "Invalid or expired media link");
                        return;
                    }
                } catch (NumberFormatException invalid) {
                    sendSimple(out, 403, "text/plain", "Invalid media link");
                    return;
                }
                relayBase = "http://" + socket.getLocalAddress().getHostAddress() + ":" + socket.getLocalPort() + "/media";
            }

            String upstreamUrl = targetUrl;
            for (String key : new String[]{"_HLS_msn", "_HLS_part", "_HLS_skip"}) {
                String value = query.get(key);
                if (value != null && value.matches("[0-9]+|YES|v2")) {
                    upstreamUrl += (upstreamUrl.contains("?") ? "&" : "?") + key + "=" + value;
                }
            }
            HttpURLConnection conn = connection = openWithRedirects(
                upstreamUrl,
                method,
                customUa,
                reqHeaders.get("range"),
                castRelay ? null : query.get("mac"),
                castRelay ? null : query.get("token"),
                6
            );

            int status = conn.getResponseCode();
            String contentType = conn.getContentType();
            if (contentType == null) contentType = "application/octet-stream";
            URL finalUrl = conn.getURL();

            boolean isM3u8 = finalUrl.getPath().toLowerCase().endsWith(".m3u8") ||
                contentType.toLowerCase().contains("mpegurl");

            if ("HEAD".equals(method)) {
                String length = conn.getHeaderField("Content-Length");
                out.write(("HTTP/1.1 " + status + " Response\r\n"
                    + "Access-Control-Allow-Origin: *\r\n"
                    + "Content-Type: " + contentType + "\r\n"
                    + (length == null ? "" : "Content-Length: " + length + "\r\n")
                    + "Connection: close\r\n\r\n").getBytes(StandardCharsets.UTF_8));
                out.flush();
                return;
            }
            InputStream in = (status >= 200 && status < 400)
                ? conn.getInputStream()
                : conn.getErrorStream();

            if (in == null) {
                sendSimple(out, status, "text/plain", "Empty upstream response");
                conn.disconnect();
                socket.close();
                return;
            }

            if (isM3u8 && (castRelay || !"1".equals(query.get("raw"))) && status >= 200 && status < 300) {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) != -1) {
                    if (baos.size() + n > MAX_PLAYLIST_BYTES) {
                        sendSimple(out, 502, "text/plain", "HLS playlist too large");
                        return;
                    }
                    baos.write(buf, 0, n);
                }
                in.close();
                conn.disconnect();

                String body = baos.toString("UTF-8");
                String rewritten = body.trim().startsWith("#EXTM3U")
                    ? rewriteM3u8(body, finalUrl, customUa, relayBase, expires) : body;
                byte[] bytes = rewritten.getBytes(StandardCharsets.UTF_8);

                StringBuilder respHeaders = new StringBuilder();
                respHeaders.append("HTTP/1.1 ").append(status).append(" OK\r\n");
                respHeaders.append("Access-Control-Allow-Origin: *\r\n");
                respHeaders.append("Access-Control-Allow-Headers: *\r\n");
                respHeaders.append("Access-Control-Expose-Headers: *\r\n");
                respHeaders.append("Content-Type: application/vnd.apple.mpegurl; charset=utf-8\r\n");
                respHeaders.append("Cache-Control: no-store\r\n");
                respHeaders.append("Content-Length: ").append(bytes.length).append("\r\n");
                respHeaders.append("Connection: close\r\n\r\n");

                out.write(respHeaders.toString().getBytes(StandardCharsets.UTF_8));
                out.write(bytes);
                out.flush();
                socket.close();
                return;
            }

            StringBuilder respHeaders = new StringBuilder();
            respHeaders.append("HTTP/1.1 ").append(status).append(status == 206 ? " Partial Content\r\n" : " OK\r\n");
            respHeaders.append("Access-Control-Allow-Origin: *\r\n");
            respHeaders.append("Access-Control-Allow-Headers: *\r\n");
            respHeaders.append("Access-Control-Expose-Headers: *\r\n");
            respHeaders.append("X-IPTV-Source-Url: ").append(finalUrl.toExternalForm()).append("\r\n");
            respHeaders.append("Content-Type: ").append(contentType).append("\r\n");

            String contentLen = conn.getHeaderField("Content-Length");
            if (contentLen != null) {
                respHeaders.append("Content-Length: ").append(contentLen).append("\r\n");
            }
            String contentRange = conn.getHeaderField("Content-Range");
            if (contentRange != null) {
                respHeaders.append("Content-Range: ").append(contentRange).append("\r\n");
            }
            String acceptRanges = conn.getHeaderField("Accept-Ranges");
            if (acceptRanges != null) {
                respHeaders.append("Accept-Ranges: ").append(acceptRanges).append("\r\n");
            }
            respHeaders.append("Connection: close\r\n\r\n");
            out.write(respHeaders.toString().getBytes(StandardCharsets.UTF_8));

            BufferedInputStream bis = new BufferedInputStream(in, 32768);
            byte[] buf = new byte[32768];
            int len;
            while ((len = bis.read(buf)) != -1) {
                out.write(buf, 0, len);
            }
            out.flush();
            bis.close();
            conn.disconnect();
            socket.close();
        } catch (Exception ignored) {
            // A disconnected receiver cancels the upstream request.
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static HttpURLConnection openWithRedirects(
        String urlStr,
        String method,
        String ua,
        String rangeHeader,
        String mac,
        String token,
        int redirectsLeft
    ) throws Exception {
        URL url = new URL(urlStr);
        requireHttp(url);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(30000);
        conn.setRequestMethod(method);
        conn.setRequestProperty("User-Agent", ua);
        conn.setRequestProperty("Accept", "*/*");
        conn.setRequestProperty("Accept-Encoding", "identity");
        if (rangeHeader != null && !rangeHeader.isEmpty()) {
            conn.setRequestProperty("Range", rangeHeader);
        }
        if (mac != null && !mac.isEmpty()) {
            conn.setRequestProperty("Cookie", "mac=" + URLEncoder.encode(mac, "UTF-8") + "; stb_lang=en; timezone=UTC");
        }
        if (token != null && !token.isEmpty()) {
            conn.setRequestProperty("Authorization", "Bearer " + token);
        }

        int code = conn.getResponseCode();
        if (code >= 300 && code < 400 && redirectsLeft > 0) {
            String loc = conn.getHeaderField("Location");
            if (loc != null && !loc.isEmpty()) {
                URL next = new URL(url, loc);
                conn.disconnect();
                boolean sameOrigin = url.getProtocol().equals(next.getProtocol())
                    && url.getHost().equalsIgnoreCase(next.getHost())
                    && effectivePort(url) == effectivePort(next);
                return openWithRedirects(next.toString(), method, ua, rangeHeader,
                    sameOrigin ? mac : null, sameOrigin ? token : null, redirectsLeft - 1);
            }
        }
        return conn;
    }

    private static int effectivePort(URL url) {
        return url.getPort() == -1 ? url.getDefaultPort() : url.getPort();
    }

    private static String rewriteM3u8(String body, URL baseUrl, String ua, String relayBase, long expires) {
        StringBuilder rewritten = new StringBuilder();
        for (String line : body.split("\\r?\\n", -1)) {
            String trimmed = line.trim();
            if (trimmed.startsWith("#")) {
                Matcher matcher = HLS_URI.matcher(line);
                StringBuffer result = new StringBuffer();
                while (matcher.find()) {
                    String uri = proxyReference(baseUrl, matcher.group(1), ua, relayBase, expires);
                    matcher.appendReplacement(result, Matcher.quoteReplacement("URI=\"" + uri + "\""));
                }
                matcher.appendTail(result);
                rewritten.append(result);
            } else if (!trimmed.isEmpty()) {
                rewritten.append(proxyReference(baseUrl, trimmed, ua, relayBase, expires));
            }
            rewritten.append('\n');
        }
        return rewritten.toString();
    }

    private static String proxyReference(URL baseUrl, String reference, String ua, String relayBase, long expires) {
        try {
            URL target = new URL(baseUrl, reference);
            String proxied = relayBase == null
                ? "http://127.0.0.1:" + PORT + "/proxy?url=" + URLEncoder.encode(target.toString(), "UTF-8")
                    + "&ua=" + URLEncoder.encode(ua, "UTF-8")
                : castResourceUrl(relayBase, target, ua, expires);
            return proxied;
        } catch (Exception invalid) {
            return reference;
        }
    }

    private static Map<String, String> parseQuery(String pathAndQuery) {
        Map<String, String> map = new HashMap<>();
        int qIdx = pathAndQuery.indexOf('?');
        if (qIdx < 0) return map;
        String qs = pathAndQuery.substring(qIdx + 1);
        for (String pair : qs.split("&")) {
            int eq = pair.indexOf('=');
            if (eq > 0) {
                try {
                    String k = URLDecoder.decode(pair.substring(0, eq), "UTF-8");
                    String v = URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
                    map.put(k, v);
                } catch (Exception ignored) {}
            }
        }
        return map;
    }

    private static void sendSimple(OutputStream out, int status, String contentType, String body) throws Exception {
        byte[] b = body.getBytes(StandardCharsets.UTF_8);
        String h = "HTTP/1.1 " + status + " OK\r\n" +
            "Access-Control-Allow-Origin: *\r\n" +
            "Content-Type: " + contentType + "\r\n" +
            "Content-Length: " + b.length + "\r\n" +
            "Connection: close\r\n\r\n";
        out.write(h.getBytes(StandardCharsets.UTF_8));
        out.write(b);
        out.flush();
    }
}
