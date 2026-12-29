package io.github.astonikum.allworker;

import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.CookieManager;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

final class Server {
    static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("panel", Context.MODE_PRIVATE);
    }

    static String origin(String input) {
        String address = input.trim();
        URI uri = URI.create(address.contains("://") ? address : "https://" + address);
        if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null ||
            uri.getUserInfo() != null || uri.getQuery() != null || uri.getFragment() != null ||
            uri.getPort() == 0 || uri.getPort() > 65535 ||
            !(uri.getPath().isEmpty() || uri.getPath().equals("/")) ||
            uri.getRawAuthority().endsWith(":")) throw new IllegalArgumentException();
        return "https://" + uri.getHost() + (uri.getPort() < 0 || uri.getPort() == 443 ? "" : ":" + uri.getPort());
    }

    static HttpsURLConnection post(String server, JSONObject body, String cookie) throws Exception {
        HttpsURLConnection c = (HttpsURLConnection) new URL(server + "/api").openConnection();
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(12000);
        c.setReadTimeout(12000);
        c.setRequestMethod("POST");
        c.setRequestProperty("Content-Type","application/json");
        c.setRequestProperty("Origin",server);
        if (cookie != null) c.setRequestProperty("Cookie", cookie);
        c.setDoOutput(true);
        try (java.io.OutputStream out = c.getOutputStream()) {
            out.write(body.toString().getBytes(StandardCharsets.UTF_8));
        }
        return c;
    }

    static String cookie(String server) {
        String cookies = CookieManager.getInstance().getCookie(server + "/");
        if (cookies != null) for (String part : cookies.split("; *"))
            if (part.startsWith("__Host-aw=")) return part;
        return null;
    }

    static JSONObject signals(String server, String cookie, long after) throws Exception {
        HttpsURLConnection c = post(server, new JSONObject().put("op","signals").put("after",after),cookie);
        try {
            if (c.getResponseCode() == 401) return null;
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                byte[] buffer = new byte[4096];
                for (int n; (n = in.read(buffer)) != -1;) {
                    if (bytes.size() + n > 1048576) throw new java.io.IOException();
                    bytes.write(buffer,0,n);
                }
                return new JSONObject(bytes.toString("UTF-8"));
            }
        } finally { c.disconnect(); }
    }
}
