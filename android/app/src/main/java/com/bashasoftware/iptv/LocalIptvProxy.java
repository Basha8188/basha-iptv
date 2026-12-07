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

    public static synchronized void start() {
        if (running) return;
        running = true;
        pool = Executors.newCachedThreadPool();
        pool.execute(() -> {
            try {
                serverSocket = new ServerSocket(PORT, 50, InetAddress.getByName("127.0.0.1"));
                while (running) {
                    Socket client = serverSocket.accept();
                    pool.execute(() -> handleClient(client));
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
        } catch (Exception ignored) {}
    }

    private static void handleClient(Socket socket) {
        try {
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

            if (!pathAndQuery.startsWith("/proxy")) {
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

            HttpURLConnection conn = openWithRedirects(
                targetUrl,
                method,
                customUa,
                reqHeaders.get("range"),
                query.get("mac"),
                query.get("token"),
                6
            );

            int status = conn.getResponseCode();
            String contentType = conn.getContentType();
            if (contentType == null) contentType = "application/octet-stream";
            URL finalUrl = conn.getURL();

            boolean isM3u8 = finalUrl.getPath().toLowerCase().endsWith(".m3u8") ||
                contentType.toLowerCase().contains("mpegurl");

            InputStream in = (status >= 200 && status < 400)
                ? conn.getInputStream()
                : conn.getErrorStream();

            if (in == null) {
                sendSimple(out, status, "text/plain", "Empty upstream response");
                conn.disconnect();
                socket.close();
                return;
            }

            if (isM3u8 && status >= 200 && status < 300) {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) != -1) {
                    baos.write(buf, 0, n);
                }
                in.close();
                conn.disconnect();

                String body = baos.toString("UTF-8");
                String rewritten = rewriteM3u8(body, finalUrl, customUa);
                byte[] bytes = rewritten.getBytes(StandardCharsets.UTF_8);

                StringBuilder respHeaders = new StringBuilder();
                respHeaders.append("HTTP/1.1 ").append(status).append(" OK\r\n");
                respHeaders.append("Access-Control-Allow-Origin: *\r\n");
                respHeaders.append("Access-Control-Allow-Headers: *\r\n");
                respHeaders.append("Access-Control-Expose-Headers: *\r\n");
                respHeaders.append("Content-Type: application/vnd.apple.mpegurl; charset=utf-8\r\n");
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
            try { socket.close(); } catch (Exception ignored2) {}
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
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(30000);
        conn.setRequestMethod(method);
        conn.setRequestProperty("User-Agent", ua);
        conn.setRequestProperty("Accept", "*/*");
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
                return openWithRedirects(next.toString(), method, ua, rangeHeader, mac, token, redirectsLeft - 1);
            }
        }
        return conn;
    }

    private static String rewriteM3u8(String body, URL baseUrl, String ua) {
        StringBuilder sb = new StringBuilder();
        String[] lines = body.split("\\r?\\n");
        String encodedUa = "";
        try {
            encodedUa = "&ua=" + URLEncoder.encode(ua, "UTF-8");
        } catch (Exception ignored) {}

        for (String line : lines) {
            String trimmed = line.trim();
            if (trimmed.isEmpty()) {
                sb.append("\n");
                continue;
            }
            if (trimmed.startsWith("#")) {
                // Rewrite URI="..." inside #EXT-X-KEY or #EXT-X-MEDIA
                if (trimmed.contains("URI=\"")) {
                    try {
                        int start = line.indexOf("URI=\"") + 5;
                        int end = line.indexOf("\"", start);
                        if (end > start) {
                            String uri = line.substring(start, end);
                            String abs = new URL(baseUrl, uri).toString();
                            String proxied = "http://127.0.0.1:" + PORT + "/proxy?url=" + URLEncoder.encode(abs, "UTF-8") + encodedUa;
                            sb.append(line.substring(0, start)).append(proxied).append(line.substring(end)).append("\n");
                            continue;
                        }
                    } catch (Exception ignored) {}
                }
                sb.append(line).append("\n");
                continue;
            }

            try {
                String abs = new URL(baseUrl, trimmed).toString();
                String proxied = "http://127.0.0.1:" + PORT + "/proxy?url=" + URLEncoder.encode(abs, "UTF-8") + encodedUa;
                sb.append(proxied).append("\n");
            } catch (Exception e) {
                sb.append(line).append("\n");
            }
        }
        return sb.toString();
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
