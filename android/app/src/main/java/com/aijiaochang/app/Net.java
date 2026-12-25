package com.aijiaochang.app;

import android.content.Context;
import android.net.wifi.WifiManager;
import android.os.ParcelFileDescriptor;
import android.util.Base64;
import com.getcapacitor.JSObject;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;
import org.json.JSONObject;

/** 替界面上网。网页里的 fetch 受跨域限制，调不了 AI 接口和音源；这里没有这个限制。 */
class Net {
    static final String AGENT = "Mozilla/5.0 (Linux; Android) AIJiaoChang";

    interface Say {
        void to(JSObject what);
    }

    private final Files files;
    private final Map<String, HttpURLConnection> going = new ConcurrentHashMap<>();
    private final Map<String, Boolean> stopped = new ConcurrentHashMap<>();

    Net(Files files) {
        this.files = files;
    }

    void stop(String id) {
        stopped.put(id, true);
        HttpURLConnection k = going.remove(id);
        if (k != null) k.disconnect();
    }

    private static JSObject msg(String id) {
        JSObject o = new JSObject();
        o.put("id", id);
        return o;
    }

    /**
     * ask：url、method、headers，以及
     * body（base64）或 upload（要发送的文件）；pin 是对方证书的指纹；
     * save { name, mime } 存进音乐库，或 save { own, append } 存进软件自己的文件夹；没有 save 就把内容一段段发回界面。
     */
    void run(String id, JSObject ask, Say say) {
        HttpURLConnection k = null;
        try {
            URL url = new URL(ask.getString("url"));
            String pin = ask.getString("pin");
            boolean local = local(url);
            if (!local && !"https".equals(url.getProtocol())) throw new IOException("https only");
            k = (HttpURLConnection) (pin == null && !local ? url.openConnection() : url.openConnection(Proxy.NO_PROXY));
            if (pin != null) trust((HttpsURLConnection) k, pin);
            going.put(id, k);
            if (stopped.containsKey(id)) return;
            k.setConnectTimeout(pin == null ? 20000 : 4000);
            k.setReadTimeout(ask.optInt("quiet", 310000));
            k.setRequestProperty("User-Agent", AGENT);
            k.setRequestMethod(ask.optString("method", "GET"));
            JSONObject heads = ask.optJSONObject("headers");
            if (heads != null) for (Iterator<String> i = heads.keys(); i.hasNext(); ) {
                String name = i.next();
                k.setRequestProperty(name, heads.getString(name));
            }
            JSObject save = ask.getJSObject("save");
            if (save != null) k.setRequestProperty("Accept-Encoding", "identity");
            send(id, k, ask, say);
            int code = k.getResponseCode();
            JSObject head = msg(id);
            JSObject back = new JSObject();
            for (Map.Entry<String, List<String>> h : k.getHeaderFields().entrySet()) if (h.getKey() != null) back.put(h.getKey(), String.join(", ", h.getValue()));
            head.put("status", code);
            head.put("headers", back);
            InputStream in = code >= 400 ? k.getErrorStream() : k.getInputStream();
            if (save != null && code < 300) keep(id, k, in, code, save, say);
            else {
                say.to(head);
                byte[] buf = new byte[49152]; // 3 的倍数，拼起来的 base64 才不会断
                for (int n; in != null && (n = in.read(buf)) >= 0; ) {
                    if (n == 0) continue;
                    JSObject o = msg(id);
                    o.put("data", Base64.encodeToString(buf, 0, n, Base64.NO_WRAP));
                    say.to(o);
                }
            }
            JSObject o = msg(id);
            o.put("done", true);
            if (save != null) o.put("status", code);
            say.to(o);
        } catch (Exception e) {
            JSObject o = msg(id);
            o.put("error", stopped.containsKey(id) ? "stopped" : e instanceof java.net.SocketTimeoutException ? "timeout" : e.getClass().getSimpleName() + ": " + e.getMessage());
            say.to(o);
        } finally {
            going.remove(id);
            stopped.remove(id);
            if (k != null) k.disconnect();
        }
    }

    /** 手机本机上的接口，例如在 Termux 里跑的模型，可以不加密。 */
    private static boolean local(URL u) {
        return "http".equals(u.getProtocol()) && ("127.0.0.1".equals(u.getHost()) || "localhost".equals(u.getHost()));
    }

    private void send(String id, HttpURLConnection k, JSObject ask, Say say) throws Exception {
        String body = ask.getString("body"), up = ask.getString("upload");
        if (body != null) {
            byte[] b = Base64.decode(body, Base64.DEFAULT);
            k.setDoOutput(true);
            k.setFixedLengthStreamingMode(b.length);
            try (OutputStream out = k.getOutputStream()) {
                out.write(b);
            }
        } else if (up != null) try (ParcelFileDescriptor fd = files.open(up); InputStream in = new FileInputStream(fd.getFileDescriptor())) {
            k.setDoOutput(true);
            k.setFixedLengthStreamingMode(fd.getStatSize());
            try (OutputStream out = k.getOutputStream()) {
                byte[] buf = new byte[1 << 16];
                long got = 0, last = 0;
                for (int n; (n = in.read(buf)) > 0; ) {
                    if (stopped.containsKey(id)) throw new IOException("stopped");
                    out.write(buf, 0, n);
                    got += n;
                    long now = System.currentTimeMillis();
                    if (now - last < 200) continue;
                    last = now;
                    say.to(step(id, got, fd.getStatSize()));
                }
            }
        }
    }

    private void keep(String id, HttpURLConnection k, InputStream in, int code, JSObject save, Say say) throws Exception {
        String own = save.getString("own");
        long total = k.getContentLengthLong(), got = 0;
        Files.Saving file = null;
        OutputStream out;
        if (own == null) out = (file = files.new Saving(save.getString("name"), save.getString("mime"))).out;
        else {
            File f = files.own(own);
            f.getParentFile().mkdirs();
            boolean more = code == 206;
            if (more) {
                got = f.length();
                total += got;
            }
            out = new FileOutputStream(f, more);
        }
        try {
            byte[] buf = new byte[1 << 16];
            long last = 0;
            for (int n; (n = in.read(buf)) > 0; ) {
                if (stopped.containsKey(id)) throw new IOException("stopped");
                out.write(buf, 0, n);
                got += n;
                long now = System.currentTimeMillis();
                if (now - last < 200) continue;
                last = now;
                say.to(step(id, got, total));
            }
            if (total > 0 && got != total) throw new IOException("cut off");
            if (file == null) out.close();
            else {
                file.done();
                JSObject o = msg(id);
                o.put("saved", file.uri.toString());
                say.to(o);
            }
        } catch (Exception e) {
            if (file == null) out.close(); // 软件自己的文件留着，下次接着下
            else file.undo();
            throw e;
        }
    }

    private static JSObject step(String id, long got, long total) {
        JSObject o = msg(id);
        o.put("got", got);
        o.put("total", Math.max(0, total));
        return o;
    }

    /** 只认指定的那一张证书，主机名是什么都行（电脑的地址会变）。 */
    private static void trust(HttpsURLConnection k, String pin) throws Exception {
        X509TrustManager only = new X509TrustManager() {
            @Override
            public void checkClientTrusted(X509Certificate[] c, String a) throws CertificateException {
                throw new CertificateException();
            }

            @Override
            public void checkServerTrusted(X509Certificate[] c, String a) throws CertificateException {
                try {
                    byte[] is = MessageDigest.getInstance("SHA-256").digest(c[0].getEncoded());
                    if (!MessageDigest.isEqual(Files.hex(is).getBytes(StandardCharsets.UTF_8), pin.getBytes(StandardCharsets.UTF_8))) throw new CertificateException("wrong computer");
                } catch (java.security.NoSuchAlgorithmException e) {
                    throw new CertificateException(e);
                }
            }

            @Override
            public X509Certificate[] getAcceptedIssuers() {
                return new X509Certificate[0];
            }
        };
        SSLContext ssl = SSLContext.getInstance("TLS");
        ssl.init(null, new TrustManager[] { only }, null);
        k.setSSLSocketFactory(ssl.getSocketFactory());
        k.setHostnameVerifier((host, session) -> true);
    }

    /** 电脑换了地址时，在局域网里喊一声，等它回答。回答里只有地址和端口，真假由证书来认。 */
    static String find(Context ctx, String id, int port) {
        WifiManager.MulticastLock lock = ((WifiManager) ctx.getApplicationContext().getSystemService(Context.WIFI_SERVICE)).createMulticastLock("aijc");
        try (DatagramSocket s = new DatagramSocket(null)) {
            lock.acquire();
            s.setBroadcast(true);
            s.bind(new InetSocketAddress(0));
            s.setSoTimeout(700);
            byte[] q = ("aijc?" + id).getBytes(StandardCharsets.UTF_8);
            byte[] buf = new byte[200];
            for (int i = 0; i < 3; i++) {
                s.send(new DatagramPacket(q, q.length, InetAddress.getByName("255.255.255.255"), port));
                try {
                    DatagramPacket p = new DatagramPacket(buf, buf.length);
                    s.receive(p);
                    String r = new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8);
                    if (r.startsWith("aijc!" + id + ":")) return p.getAddress().getHostAddress() + r.substring(r.lastIndexOf(':'));
                } catch (java.net.SocketTimeoutException ignored) {}
            }
        } catch (Exception ignored) {
        } finally {
            if (lock.isHeld()) lock.release();
        }
        return null;
    }
}
