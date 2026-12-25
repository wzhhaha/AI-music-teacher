package com.aijiaochang.app;

import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;

/**
 * 界面用 https://localhost/_/… 取歌曲和封面。
 * /_/file?u=地址 手机里的文件；/_/net?u=网址 网上的歌；/_/img?u=网址 网上的封面，看过的会缓存。
 */
class Serve extends BridgeWebViewClient {
    private static final long CACHE = 60L << 20;
    private final Bridge bridge;
    private final Files files;
    private final File cache;

    Serve(Bridge bridge, Files files) {
        super(bridge);
        this.bridge = bridge;
        this.files = files;
        cache = new File(bridge.getContext().getCacheDir(), "img");
        cache.mkdirs();
        new Thread(this::tidy).start();
    }

    private void tidy() {
        File[] all = cache.listFiles();
        if (all == null) return;
        Arrays.sort(all, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));
        long sum = 0;
        for (File f : all) if ((sum += f.length()) > CACHE) f.delete();
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
        Uri u = req.getUrl();
        String path = u.getPath();
        if (path == null || !path.startsWith("/_/") || !"localhost".equals(u.getHost())) return super.shouldInterceptRequest(view, req);
        // 只给界面里的图片、声音和 fetch 用，不能当网页打开
        if (req.isForMainFrame() || req.getRequestHeaders().containsKey("Upgrade-Insecure-Requests")) return fail(403);
        String at = u.getQueryParameter("u");
        if (at == null) return fail(400);
        String range = null;
        for (Map.Entry<String, String> h : req.getRequestHeaders().entrySet()) if ("range".equalsIgnoreCase(h.getKey())) range = h.getValue();
        try {
            return switch (path) {
                case "/_/file" -> file(at, range, u.getQueryParameter("t"));
                case "/_/net" -> net(at, range);
                case "/_/img" -> image(at);
                default -> fail(404);
            };
        } catch (Exception e) {
            return fail(e instanceof java.io.FileNotFoundException || e instanceof SecurityException ? 404 : 502);
        }
    }

    private static WebResourceResponse fail(int code) {
        return new WebResourceResponse("text/plain", "utf-8", code, "Error", new HashMap<>(), new ByteArrayInputStream(new byte[0]));
    }

    private WebResourceResponse file(String at, String range, String type) throws IOException {
        ParcelFileDescriptor fd = files.open(at);
        long size = fd.getStatSize(), from = 0, to = size - 1;
        boolean part = range != null && range.startsWith("bytes=");
        if (part) {
            String[] r = range.substring(6).split(",")[0].split("-", 2);
            if (r[0].isEmpty()) from = Math.max(0, size - Long.parseLong(r[1].trim()));
            else {
                from = Long.parseLong(r[0].trim());
                if (r.length > 1 && !r[1].trim().isEmpty()) to = Math.min(to, Long.parseLong(r[1].trim()));
            }
        }
        Map<String, String> h = new HashMap<>();
        h.put("Accept-Ranges", "bytes");
        if (from > to && size > 0) {
            fd.close();
            h.put("Content-Range", "bytes */" + size);
            return new WebResourceResponse("text/plain", null, 416, "Range Not Satisfiable", h, new ByteArrayInputStream(new byte[0]));
        }
        h.put("Content-Length", String.valueOf(to - from + 1));
        if (part) h.put("Content-Range", "bytes " + from + "-" + to + "/" + size);
        FileInputStream in = new ParcelFileDescriptor.AutoCloseInputStream(fd);
        in.getChannel().position(from);
        return new WebResourceResponse(type == null ? "application/octet-stream" : type, null, part ? 206 : 200, part ? "Partial Content" : "OK", h, new Part(in, from, to + 1));
    }

    private static HttpURLConnection connect(String at, String range) throws IOException {
        URL url = new URL(at);
        if (!"https".equals(url.getProtocol())) throw new IOException("https only");
        HttpURLConnection k = (HttpURLConnection) url.openConnection();
        k.setConnectTimeout(12000);
        k.setReadTimeout(30000);
        k.setRequestProperty("User-Agent", Net.AGENT);
        k.setRequestProperty("Accept-Encoding", "identity"); // 压缩过的长度和范围对不上
        if (range != null) k.setRequestProperty("Range", range);
        return k;
    }

    private WebResourceResponse net(String at, String range) throws IOException {
        HttpURLConnection first = connect(at, range);
        int code;
        try {
            code = first.getResponseCode();
        } catch (IOException e) { // 手机网络常会断一下，再试一次
            first.disconnect();
            code = (first = connect(at, range)).getResponseCode();
        }
        HttpURLConnection k = first;
        if (code >= 300) {
            k.disconnect();
            return fail(code < 400 ? 502 : code);
        }
        Map<String, String> h = new HashMap<>();
        for (String name : new String[] { "Content-Length", "Content-Range", "Accept-Ranges" }) if (k.getHeaderField(name) != null) h.put(name, k.getHeaderField(name));
        long from = 0, end = k.getContentLengthLong();
        String cr = k.getHeaderField("Content-Range"); // bytes 100-999/1000
        if (code == 206 && cr != null) try {
            from = Long.parseLong(cr.substring(cr.indexOf(' ') + 1, cr.indexOf('-')).trim());
            end = Long.parseLong(cr.substring(cr.indexOf('-') + 1, cr.indexOf('/')).trim()) + 1;
        } catch (RuntimeException ignored) {}
        String type = k.getContentType();
        InputStream in = new FilterInputStream(k.getInputStream()) {
            @Override
            public void close() {
                k.disconnect(); // 换歌时马上断开，不等它下完
            }
        };
        return new WebResourceResponse(type == null ? "audio/mpeg" : type.split(";")[0].trim(), null, code, code == 206 ? "Partial Content" : "OK", h, new Part(in, from, end < 0 ? Long.MAX_VALUE : end));
    }

    private WebResourceResponse image(String at) throws Exception {
        File f = new File(cache, Files.hex(java.security.MessageDigest.getInstance("SHA-1").digest(at.getBytes("UTF-8"))));
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "max-age=86400");
        // 等到真正读取时才去下载：这里一等，别的请求也会跟着排队
        return new WebResourceResponse("image/jpeg", null, 200, "OK", h, new InputStream() {
            private InputStream in;

            private InputStream get() throws IOException {
                if (in != null) return in;
                if (f.exists()) f.setLastModified(System.currentTimeMillis());
                else download(at, f);
                return in = new FileInputStream(f);
            }

            @Override
            public int read() throws IOException {
                return get().read();
            }

            @Override
            public int read(byte[] b, int off, int len) throws IOException {
                return get().read(b, off, len);
            }

            @Override
            public void close() throws IOException {
                if (in != null) in.close();
            }
        });
    }

    private void download(String at, File f) throws IOException {
        HttpURLConnection k = connect(at, null);
        File tmp = File.createTempFile("img", null, cache);
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            if (k.getResponseCode() != 200) throw new IOException("no picture");
            byte[] buf = new byte[16384];
            long sum = 0;
            try (InputStream in = k.getInputStream()) {
                for (int n; (n = in.read(buf)) > 0; out.write(buf, 0, n)) if ((sum += n) > 12 << 20) throw new IOException("too big");
            }
        } catch (IOException e) {
            tmp.delete();
            throw e;
        } finally {
            k.disconnect();
        }
        if (!tmp.renameTo(f)) tmp.delete();
    }

    /**
     * 整个文件里 from 到 end 的一段。WebView 收到带范围的请求时，会自己再往前跳 from 个字节，
     * 而这里的数据已经从 from 开始了，所以那一跳只记数，不真的跳过内容。
     */
    private static class Part extends FilterInputStream {
        private final long end;
        private long ahead; // 还没被“跳过”的开头
        private long at;

        Part(InputStream in, long from, long end) {
            super(in);
            this.end = end;
            ahead = at = from;
        }

        @Override
        public long skip(long n) throws IOException {
            if (ahead > 0) {
                long k = Math.min(n, ahead);
                ahead -= k;
                return k;
            }
            long k = in.skip(Math.min(n, end - at));
            at += k;
            return k;
        }

        @Override
        public int read() throws IOException {
            byte[] b = new byte[1];
            return read(b, 0, 1) < 0 ? -1 : b[0] & 255;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            ahead = 0;
            if (at >= end) return -1;
            int n = in.read(b, off, (int) Math.min(len, end - at));
            if (n > 0) at += n;
            return n;
        }

        /** WebView 用它判断请求的范围有没有超出文件，所以要从文件开头算起。不知道长度时返回 0。 */
        @Override
        public int available() {
            return end == Long.MAX_VALUE ? 0 : (int) Math.min(Integer.MAX_VALUE, ahead > 0 ? end : end - at);
        }
    }
}
