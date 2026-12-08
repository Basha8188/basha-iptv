package com.bashasoftware.iptv;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Native Android Smart TV Casting Manager:
 * 1. SSDP / UPnP / DLNA Smart TV discovery & direct AVTransport casting (Samsung, LG, Sony, Android TV, Kodi, etc.)
 * 2. System Cast / Wireless Display / Smart View settings launcher
 * 3. External Cast App / Player chooser (Web Video Caster, BubbleUPnP, VLC, etc.)
 */
public class AndroidCastManager {

    public static class TvDevice {
        public final String id;
        public final String name;
        public final String manufacturer;
        public final String host;
        public final String controlUrl;

        public TvDevice(String id, String name, String manufacturer, String host, String controlUrl) {
            this.id = id;
            this.name = name;
            this.manufacturer = manufacturer;
            this.host = host;
            this.controlUrl = controlUrl;
        }
    }

    public static List<TvDevice> discoverTvs(Context context) {
        Map<String, String> locationUrls = new LinkedHashMap<>();
        WifiManager.MulticastLock multicastLock = null;
        DatagramSocket socket = null;

        try {
            WifiManager wifi = (WifiManager) context.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wifi != null) {
                multicastLock = wifi.createMulticastLock("basha_iptv_ssdp");
                multicastLock.setReferenceCounted(true);
                multicastLock.acquire();
            }

            socket = new DatagramSocket();
            socket.setReuseAddress(true);
            socket.setSoTimeout(450);

            InetAddress group = InetAddress.getByName("239.255.255.250");
            String[] searchTargets = new String[] {
                "urn:schemas-upnp-org:service:AVTransport:1",
                "urn:schemas-upnp-org:device:MediaRenderer:1"
            };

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

            long deadline = System.currentTimeMillis() + 2300;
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
                o.put("type", "dlna");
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
            conn.setConnectTimeout(1500);
            conn.setReadTimeout(1500);
            conn.setRequestMethod("GET");
            if (conn.getResponseCode() != 200) return null;

            String xml = readStream(conn.getInputStream());
            if (xml == null || !xml.contains("AVTransport")) return null;

            String name = extractXmlTag(xml, "friendlyName");
            if (name == null || name.isEmpty()) name = "Smart TV (" + fallbackHost + ")";
            String manufacturer = extractXmlTag(xml, "manufacturer");
            if (manufacturer == null || manufacturer.isEmpty()) manufacturer = "Smart TV";

            String controlPath = extractAvTransportControlUrl(xml);
            if (controlPath == null || controlPath.isEmpty()) return null;

            String resolvedControlUrl = new URL(url, controlPath).toString();
            String host = url.getHost() != null ? url.getHost() : fallbackHost;
            return new TvDevice(resolvedControlUrl, name, manufacturer, host, resolvedControlUrl);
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

    public static void openSystemCastSettings(Context context) {
        try {
            Intent intent = new Intent(Settings.ACTION_CAST_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(fallback);
            } catch (Exception ignored) {}
        }
    }

    public static void openExternalCastApp(Context context, String streamUrl, String title) {
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(Uri.parse(streamUrl), guessMimeType(streamUrl));
        if (title != null && !title.isEmpty()) {
            intent.putExtra("title", title);
        }
        Intent chooser = Intent.createChooser(intent, "إرسال البث عبر تطبيق (Web Video Caster / VLC)");
        chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        context.startActivity(chooser);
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
