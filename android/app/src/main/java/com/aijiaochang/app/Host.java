package com.aijiaochang.app;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.database.Cursor;
import android.database.sqlite.SQLiteCursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteProgram;
import android.database.sqlite.SQLiteStatement;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Message;
import android.os.Messenger;
import android.os.ParcelFileDescriptor;
import android.os.StatFs;
import android.provider.DocumentsContract;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import androidx.activity.result.ActivityResult;
import androidx.core.view.WindowCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.apache.commons.compress.archivers.tar.TarArchiveEntry;
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream;
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** 界面能用的手机功能都在这里。查歌、歌词这些逻辑在 src/host，和电脑版是同一份。 */
@CapacitorPlugin(
    name = "Host",
    permissions = {
        @Permission(alias = "audio", strings = { Manifest.permission.READ_EXTERNAL_STORAGE }),
        @Permission(alias = "audio33", strings = { "android.permission.READ_MEDIA_AUDIO" })
    }
)
public class Host extends Plugin {
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final Handler main = new Handler(Looper.getMainLooper());
    private Files files;
    private Net net;
    private SQLiteDatabase db;

    interface Job {
        void run() throws Exception;
    }

    @Override
    public void load() {
        Context ctx = getContext();
        files = new Files(ctx);
        net = new Net(files);
        db = ctx.openOrCreateDatabase("library.db", Context.MODE_PRIVATE, null);
        db.enableWriteAheadLogging();
        java.net.CookieHandler.setDefault(null); // Capacitor 默认会替每个网站保存 Cookie，这里用不着
        // 必须在网页载入之前接好
        bridge.setWebViewClient(new Serve(bridge, files));
        bridge.getWebView().addJavascriptInterface(new Sync(), "AijcHost");
        PlayService.cmd = (what, at) -> {
            JSObject o = new JSObject();
            o.put("what", what);
            o.put("at", at);
            tell("play", o);
        };
        opened(getActivity().getIntent());
    }

    /** 状态栏、手势条和摄像头挖孔占的地方，单位换算成网页的像素。 */
    void room(int... px) {
        float k = getContext().getResources().getDisplayMetrics().density;
        JSObject o = new JSObject();
        String[] side = { "t", "r", "b", "l" };
        for (int i = 0; i < 4; i++) o.put(side[i], Math.ceil(px[i] / k));
        edge = o;
        notifyListeners("room", o);
    }

    private volatile JSObject edge = new JSObject();
    volatile boolean shown; // 界面已经画出来了

    @PluginMethod
    public void ready(PluginCall call) {
        shown = true;
        call.resolve();
    }

    /** 开始听 room 之前可能已经通知过了，先问一次。 */
    @PluginMethod
    public void room(PluginCall call) {
        call.resolve(edge);
    }

    void tell(String event, JSObject data) {
        notifyListeners(event, data == null ? new JSObject() : data);
    }

    /** 用相机扫了电脑上的配对码，或点了配对链接。界面还没准备好时先留着。 */
    void opened(Intent i) {
        Uri u = i == null ? null : i.getData();
        if (u == null || !"aijc".equals(u.getScheme())) return;
        i.setData(null);
        JSObject o = new JSObject();
        o.put("url", u.toString());
        notifyListeners("link", o, true);
    }

    @Override
    protected void handleOnResume() {
        tell("resume", null);
    }

    @Override
    protected void handleOnDestroy() {
        PlayService.end(getContext());
        PlayService.cmd = null;
        if (tts != null) tts.shutdown();
        dropEar();
        pool.shutdownNow();
        db.close();
    }

    private void run(PluginCall call, Job job) {
        pool.execute(() -> {
            try {
                job.run();
            } catch (Throwable e) {
                call.reject(e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage(), e instanceof IOException && String.valueOf(e.getMessage()).contains("ENOSPC") ? "full" : null);
            }
        });
    }

    private static JSObject one(String key, Object val) {
        JSObject o = new JSObject();
        o.put(key, val);
        return o;
    }

    private static String need(PluginCall call, String key) {
        String s = call.getString(key);
        if (s == null) throw new IllegalArgumentException("no " + key);
        return s;
    }

    /* ---------- 立刻返回结果的功能 ---------- */
    private class Sync {
        @JavascriptInterface
        public String info() {
            JSObject o = new JSObject();
            o.put("sdk", Build.VERSION.SDK_INT);
            String own = android.provider.Settings.Global.getString(getContext().getContentResolver(), "device_name"); // 用户在系统设置里起的名字
            o.put("name", own != null && !own.isBlank() ? own : (Build.MODEL.toLowerCase(Locale.ROOT).startsWith(Build.MANUFACTURER.toLowerCase(Locale.ROOT)) ? "" : Build.MANUFACTURER + " ") + Build.MODEL);
            o.put("audio", audio());
            return o.toString();
        }

        @JavascriptInterface
        public String sha1(String s) throws Exception {
            return Files.hex(MessageDigest.getInstance("SHA-1").digest(s.getBytes("UTF-8")));
        }

        @JavascriptInterface
        public boolean here(String path) {
            return files.here(path);
        }

        @JavascriptInterface
        public boolean audio() {
            return getPermissionState(Build.VERSION.SDK_INT >= 33 ? "audio33" : "audio") == PermissionState.GRANTED;
        }

        /** 执行一条 SQL。查询返回 rows，修改返回 changes 和 lastInsertRowid，出错返回 error。 */
        @JavascriptInterface
        public String sql(String sql, String args) {
            JSONObject out = new JSONObject();
            try {
                JSONArray a = new JSONArray(args);
                String head = sql.trim().split("\\s", 2)[0].toUpperCase(Locale.ROOT);
                switch (head) {
                    case "SELECT" -> out.put("rows", select(sql, a));
                    case "BEGIN" -> db.beginTransaction();
                    case "COMMIT" -> {
                        db.setTransactionSuccessful();
                        db.endTransaction();
                    }
                    case "ROLLBACK" -> db.endTransaction();
                    case "INSERT", "UPDATE", "DELETE" -> {
                        try (SQLiteStatement s = db.compileStatement(sql)) {
                            bind(s, a);
                            if (head.equals("INSERT")) {
                                out.put("lastInsertRowid", s.executeInsert());
                                out.put("changes", 1);
                            } else out.put("changes", s.executeUpdateDelete());
                        }
                    }
                    default -> db.execSQL(sql);
                }
            } catch (Exception e) {
                try {
                    out.put("error", String.valueOf(e.getMessage()));
                } catch (JSONException ignored) {}
            }
            return out.toString();
        }

        private void bind(SQLiteProgram s, JSONArray a) throws JSONException {
            for (int i = 0; i < a.length(); i++) {
                Object v = a.get(i);
                if (v == JSONObject.NULL) s.bindNull(i + 1);
                else if (v instanceof Integer || v instanceof Long) s.bindLong(i + 1, ((Number) v).longValue());
                else if (v instanceof Number n) s.bindDouble(i + 1, n.doubleValue());
                else s.bindString(i + 1, v.toString());
            }
        }

        private JSONArray select(String sql, JSONArray a) throws JSONException {
            JSONArray rows = new JSONArray();
            Cursor got = db.rawQueryWithFactory((d, driver, table, q) -> {
                try {
                    bind(q, a);
                } catch (JSONException e) {
                    throw new IllegalArgumentException(e);
                }
                return new SQLiteCursor(driver, table, q);
            }, sql, null, null);
            try (Cursor c = got) {
                String[] names = c.getColumnNames();
                while (c.moveToNext()) {
                    JSONObject r = new JSONObject();
                    for (int i = 0; i < names.length; i++) {
                        r.put(names[i], switch (c.getType(i)) {
                            case Cursor.FIELD_TYPE_INTEGER -> c.getLong(i);
                            case Cursor.FIELD_TYPE_FLOAT -> c.getDouble(i);
                            case Cursor.FIELD_TYPE_NULL -> JSONObject.NULL;
                            default -> c.getString(i);
                        });
                    }
                    rows.put(r);
                }
            }
            return rows;
        }
    }

    /* ---------- 上网 ---------- */
    @PluginMethod
    public void fetch(PluginCall call) {
        JSObject ask = call.getData();
        pool.execute(() -> net.run(ask.getString("id"), ask, (o) -> tell("net", o)));
        call.resolve();
    }

    @PluginMethod
    public void halt(PluginCall call) {
        pool.execute(() -> net.stop(call.getString("id")));
        call.resolve();
    }

    /** 在局域网里找已经配对的电脑，返回“地址:端口”。 */
    @PluginMethod
    public void find(PluginCall call) {
        run(call, () -> call.resolve(one("at", Net.find(getContext(), need(call, "id"), call.getInt("port", 47210)))));
    }

    /* ---------- 文件 ---------- */
    @PluginMethod
    public void askAudio(PluginCall call) {
        String alias = Build.VERSION.SDK_INT >= 33 ? "audio33" : "audio";
        if (getPermissionState(alias) == PermissionState.GRANTED) call.resolve(one("ok", true));
        else requestPermissionForAlias(alias, call, "asked");
    }

    @PermissionCallback
    private void asked(PluginCall call) {
        call.resolve(one("ok", getPermissionState(Build.VERSION.SDK_INT >= 33 ? "audio33" : "audio") == PermissionState.GRANTED));
    }

    /** 打开系统设置里本软件的页面。用户拒绝过两次后，系统不会再弹出授权窗口。 */
    @PluginMethod
    public void settings(PluginCall call) {
        getActivity().startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null)));
        call.resolve();
    }

    @PluginMethod
    public void music(PluginCall call) {
        run(call, () -> call.resolve(one("files", files.music())));
    }

    @PluginMethod
    public void tree(PluginCall call) {
        run(call, () -> call.resolve(one("files", files.tree(Uri.parse(need(call, "uri"))))));
    }

    @PluginMethod
    public void stat(PluginCall call) {
        run(call, () -> call.resolve(files.info(need(call, "path"))));
    }

    @PluginMethod
    public void print(PluginCall call) {
        run(call, () -> call.resolve(one("fp", files.print(need(call, "path"), call.getData().getLong("size")))));
    }

    @PluginMethod
    public void sha256(PluginCall call) {
        run(call, () -> call.resolve(one("sum", files.sha256(need(call, "path")))));
    }

    @PluginMethod
    public void remove(PluginCall call) {
        run(call, () -> call.resolve(one("ok", files.remove(need(call, "path")))));
    }

    @PluginMethod
    public void write(PluginCall call) {
        run(call, () -> {
            save(files.own(need(call, "path")), Base64.decode(need(call, "data"), Base64.DEFAULT));
            call.resolve();
        });
    }

    private static void save(File f, byte[] data) throws IOException {
        f.getParentFile().mkdirs();
        File tmp = new File(f.getPath() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(data);
        }
        if (!tmp.renameTo(f)) throw new IOException("rename");
    }

    /** 封面缩到 600 像素以内再存。认不出的格式原样保存。 */
    @PluginMethod
    public void cover(PluginCall call) {
        run(call, () -> {
            byte[] data = Base64.decode(need(call, "data"), Base64.DEFAULT);
            Bitmap b = shrink(data, 600);
            if (b != null) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                b.compress(Bitmap.CompressFormat.JPEG, 88, out);
                data = out.toByteArray();
            }
            save(files.own(need(call, "path")), data);
            call.resolve();
        });
    }

    private static Bitmap shrink(byte[] data, int max) {
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(data, 0, data.length, o);
        if (o.outWidth <= 0) return null;
        int big = Math.max(o.outWidth, o.outHeight);
        o.inJustDecodeBounds = false;
        for (o.inSampleSize = 1; big / (o.inSampleSize * 2) >= max; ) o.inSampleSize *= 2;
        Bitmap b = BitmapFactory.decodeByteArray(data, 0, data.length, o);
        if (b == null) return null;
        float k = (float) max / Math.max(b.getWidth(), b.getHeight());
        return k >= 1 ? b : Bitmap.createScaledBitmap(b, Math.max(1, Math.round(b.getWidth() * k)), Math.max(1, Math.round(b.getHeight() * k)), true);
    }

    /** 没有写明时长的 MP3，由系统来算。单位是秒。 */
    @PluginMethod
    public void length(PluginCall call) {
        run(call, () -> {
            try (MediaMetadataRetriever r = new MediaMetadataRetriever(); ParcelFileDescriptor fd = files.open(need(call, "path"))) {
                r.setDataSource(fd.getFileDescriptor());
                String ms = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
                call.resolve(one("sec", ms == null ? 0 : Long.parseLong(ms) / 1000.0));
            }
        });
    }

    @PluginMethod
    public void space(PluginCall call) {
        run(call, () -> call.resolve(one("free", new StatFs(getContext().getFilesDir().getPath()).getAvailableBytes())));
    }

    /** kind：music（多选）、lyrics、pack、folder。folder 返回 uri 和 name，其余返回 files；没选就是空的。 */
    @PluginMethod
    public void pick(PluginCall call) {
        String kind = call.getString("kind", "music");
        Intent i;
        if ("folder".equals(kind)) i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        else {
            i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
            if ("music".equals(kind)) {
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                i.putExtra(Intent.EXTRA_MIME_TYPES, new String[] { "audio/*", "application/ogg", "application/octet-stream" });
            }
        }
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, i, "picked");
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult r) {
        if (call == null) return;
        Intent got = r.getData();
        run(call, () -> {
            JSObject o = new JSObject();
            JSArray list = new JSArray();
            o.put("files", list);
            if (r.getResultCode() == Activity.RESULT_OK && got != null) {
                ClipData clip = got.getClipData();
                int n = clip == null ? 1 : clip.getItemCount();
                for (int k = 0; k < n; k++) {
                    Uri u = clip == null ? got.getData() : clip.getItemAt(k).getUri();
                    if (u == null) continue;
                    try {
                        getContext().getContentResolver().takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    } catch (SecurityException ignored) {} // 有的文件管理器不给长期权限，这次仍然能用
                    if ("folder".equals(call.getString("kind"))) {
                        o.put("uri", u.toString());
                        o.put("name", label(u));
                    } else list.put(files.info(u.toString()));
                }
            }
            call.resolve(o);
        });
    }

    /** “primary:Music/日语” 显示成 “Music/日语”。 */
    private static String label(Uri tree) {
        String id = DocumentsContract.getTreeDocumentId(tree);
        String path = id.substring(id.indexOf(':') + 1);
        return path.isEmpty() ? "整个存储空间" : path;
    }

    /** 解开 .tar.bz2，只要 names 里的文件，都放在 to 这一层。 */
    @PluginMethod
    public void unpack(PluginCall call) {
        run(call, () -> {
            Set<String> names = new HashSet<>(call.getArray("names").toList());
            File to = files.own(need(call, "to")), tmp = new File(to.getPath() + ".tmp");
            Files.wipe(tmp);
            tmp.mkdirs();
            try (ParcelFileDescriptor fd = files.open(need(call, "path"));
                 TarArchiveInputStream tar = new TarArchiveInputStream(new BZip2CompressorInputStream(new java.io.BufferedInputStream(new FileInputStream(fd.getFileDescriptor()), 1 << 18)))) {
                byte[] buf = new byte[1 << 16];
                for (TarArchiveEntry e; !names.isEmpty() && (e = tar.getNextEntry()) != null; ) {
                    String name = e.getName().substring(e.getName().lastIndexOf('/') + 1);
                    if (!e.isFile() || !names.remove(name)) continue;
                    try (FileOutputStream out = new FileOutputStream(new File(tmp, name))) {
                        for (int n; (n = tar.read(buf)) > 0; ) {
                            if (Thread.interrupted()) throw new IOException("stopped");
                            out.write(buf, 0, n);
                        }
                    }
                }
                if (!names.isEmpty()) throw new IOException("missing files");
                Files.wipe(to);
                if (!tmp.renameTo(to)) throw new IOException("rename");
                call.resolve();
            } finally {
                Files.wipe(tmp);
            }
        });
    }

    /* ---------- 用系统的密钥保存 API Key ---------- */
    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.getKey("aijc", null) instanceof SecretKey k) return k;
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder("aijc", KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return g.generateKey();
    }

    @PluginMethod
    public void seal(PluginCall call) {
        run(call, () -> {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, key());
            byte[] body = c.doFinal(need(call, "text").getBytes("UTF-8")), iv = c.getIV();
            call.resolve(one("data", Base64.encodeToString(iv, Base64.NO_WRAP) + "." + Base64.encodeToString(body, Base64.NO_WRAP)));
        });
    }

    @PluginMethod
    public void unseal(PluginCall call) {
        run(call, () -> {
            String[] p = need(call, "data").split("\\.");
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(p[0], Base64.DEFAULT)));
            call.resolve(one("text", new String(c.doFinal(Base64.decode(p[1], Base64.DEFAULT)), "UTF-8")));
        });
    }

    /* ---------- 正在播放 ---------- */
    @PluginMethod
    public void now(PluginCall call) {
        String art = call.getString("art");
        Bitmap pic = null;
        if (art != null && !art.isEmpty()) {
            byte[] b = Base64.decode(art, Base64.DEFAULT);
            pic = BitmapFactory.decodeByteArray(b, 0, b.length);
        }
        Bitmap got = pic;
        JSObject d = call.getData();
        main.post(() -> {
            PlayService.Now n = PlayService.now;
            n.title = d.optString("title");
            n.artist = d.optString("artist");
            n.album = d.optString("album");
            n.playing = d.optBoolean("playing");
            n.pos = d.optDouble("pos", 0);
            n.dur = d.optDouble("dur", 0);
            n.rate = (float) d.optDouble("rate", 1);
            if (art != null) n.art = got; // 没带这一项时沿用原来的封面
            PlayService.update(getContext());
            call.resolve();
        });
    }

    /* ---------- 朗读 ---------- */
    private TextToSpeech tts;
    private boolean voiced;
    /** 正在读的每一段，读完（或被打断）时做什么。 */
    private final Map<String, Consumer<Boolean>> reading = new ConcurrentHashMap<>();

    private void voice(Runnable then) {
        if (voiced) then.run();
        else {
            TextToSpeech[] t = new TextToSpeech[1];
            t[0] = new TextToSpeech(getContext(), (status) -> main.post(() -> {
                voiced = status == TextToSpeech.SUCCESS;
                tts = voiced ? t[0] : null;
                if (voiced) tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override
                    public void onStart(String id) {}

                    @Override
                    public void onDone(String id) {
                        end(id, true);
                    }

                    @Override
                    public void onError(String id) {
                        end(id, false);
                    }

                    @Override
                    public void onStop(String id, boolean started) {
                        end(id, false);
                    }
                });
                then.run();
            }));
        }
    }

    private String begin(Consumer<Boolean> then) {
        String id = "say" + System.nanoTime();
        reading.put(id, then);
        return id;
    }

    private void end(String id, boolean whole) {
        Consumer<Boolean> then = reading.remove(id);
        if (then != null) then.accept(whole);
    }

    /** 有没有这种语言的语音。zh-HK 只回答“有中文”时，读出来的是普通话，不算有粤语。 */
    private boolean speaks(String tag) {
        return tts != null && tts.isLanguageAvailable(Locale.forLanguageTag(tag)) >= (tag.equals("zh-HK") ? 1 : 0);
    }

    /** 手机装了哪些语言的语音。 */
    @PluginMethod
    public void voices(PluginCall call) {
        main.post(() -> voice(() -> {
            JSArray out = new JSArray();
            for (String tag : new String[] { "ja-JP", "ko-KR", "en-US", "zh-CN", "yue-HK", "zh-HK" }) if (speaks(tag)) out.put(tag);
            call.resolve(one("list", out));
        }));
    }

    /** 读出来，读完了才算完成。 */
    @PluginMethod
    public void speak(PluginCall call) {
        main.post(() -> voice(() -> {
            if (tts == null) {
                call.reject("no voice");
                return;
            }
            tts.setLanguage(Locale.forLanguageTag(call.getString("lang", "ja-JP")));
            tts.setSpeechRate(call.getFloat("rate", 1f));
            String id = begin((whole) -> call.resolve());
            if (tts.speak(call.getString("text", ""), TextToSpeech.QUEUE_FLUSH, null, id) != TextToSpeech.SUCCESS) end(id, false);
        }));
    }

    /** 读出来的声音存成文件，界面要拿它来唱。 */
    @PluginMethod
    public void record(PluginCall call) {
        main.post(() -> voice(() -> {
            String lang = call.getString("lang", "ja-JP");
            if (!speaks(lang)) {
                call.reject("no voice");
                return;
            }
            tts.setLanguage(Locale.forLanguageTag(lang));
            tts.setSpeechRate(call.getFloat("rate", 1f));
            String name = "word.wav"; // 每次覆盖，只留最近一个词
            String id = begin((whole) -> {
                if (whole) call.resolve(one("path", name));
                else call.reject("no voice");
            });
            if (tts.synthesizeToFile(call.getString("text", ""), null, new File(getContext().getFilesDir(), name), id) != TextToSpeech.SUCCESS) end(id, false);
        }));
    }

    @PluginMethod
    public void hush(PluginCall call) {
        main.post(() -> {
            if (tts != null) tts.stop();
            call.resolve();
        });
    }

    /* ---------- 本机听写 ---------- */
    private Messenger ear;
    private ServiceConnection line;
    private PluginCall asking;
    private final Runnable rest = this::dropEar;

    private void dropEar() {
        main.removeCallbacks(rest);
        if (line != null) getContext().unbindService(line);
        line = null;
        ear = null;
        if (asking != null) asking.reject("听写停止了，请再试一次。");
        asking = null;
    }

    /** 一次听一句。一分钟没有新的，就关掉听写进程，把内存还给手机。 */
    @PluginMethod
    public void hear(PluginCall call) {
        main.post(() -> {
            if (asking != null) {
                call.reject("上一句还没听完，请稍等。");
                return;
            }
            main.removeCallbacks(rest);
            asking = call;
            if (ear != null) {
                ask();
                return;
            }
            line = new ServiceConnection() {
                @Override
                public void onServiceConnected(ComponentName n, IBinder b) {
                    ear = new Messenger(b);
                    ask();
                }

                @Override
                public void onServiceDisconnected(ComponentName n) {
                    dropEar(); // 进程被系统关掉了，多半是内存不够
                }
            };
            if (!getContext().bindService(new Intent(getContext(), EarService.class), line, Context.BIND_AUTO_CREATE)) dropEar();
        });
    }

    private void ask() {
        PluginCall call = asking;
        if (call == null) return;
        Message m = Message.obtain();
        Bundle b = new Bundle();
        try {
            b.putString("dir", files.own(need(call, "dir")).getPath());
            b.putString("wav", files.own(need(call, "wav")).getPath());
            b.putString("lang", call.getString("lang", "auto"));
            m.setData(b);
            m.replyTo = new Messenger(new Handler(Looper.getMainLooper(), (r) -> {
                if (asking != call) return true;
                asking = null;
                main.postDelayed(rest, 60000);
                String bad = r.getData().getString("error");
                if (bad != null) call.reject(bad);
                else call.resolve(one("text", r.getData().getString("text")));
                return true;
            }));
            ear.send(m);
        } catch (Exception e) {
            dropEar();
        }
    }

    @PluginMethod
    public void deaf(PluginCall call) {
        main.post(() -> {
            if (asking == null) dropEar();
            call.resolve();
        });
    }

    /* ---------- 其他 ---------- */
    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url", "");
        if (!url.startsWith("https://")) call.reject("只能打开 https 网页。");
        else try {
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
            call.resolve();
        } catch (android.content.ActivityNotFoundException e) {
            call.reject("手机上没有浏览器。");
        }
    }

    /** 回到桌面，音乐继续放。 */
    @PluginMethod
    public void leave(PluginCall call) {
        getActivity().moveTaskToBack(true);
        call.resolve();
    }

    private Boolean dark;

    /** 状态栏文字用深色还是浅色，跟着主题走。 */
    @PluginMethod
    public void tone(PluginCall call) {
        dark = call.getBoolean("dark", false);
        main.post(this::paint);
        call.resolve();
    }

    @Override
    protected void handleOnConfigurationChanged(android.content.res.Configuration c) {
        main.postDelayed(this::paint, 100); // 系统切换深浅色时，Capacitor 会把它改回默认
    }

    private void paint() {
        if (dark == null) return;
        var w = getActivity().getWindow();
        var c = WindowCompat.getInsetsController(w, w.getDecorView());
        c.setAppearanceLightStatusBars(!dark);
        c.setAppearanceLightNavigationBars(!dark);
        w.getDecorView().setBackgroundColor(dark ? 0xff0f1014 : 0xfff5f5f7);
    }

    /** 学唱时不让屏幕自动变暗。 */
    @PluginMethod
    public void awake(PluginCall call) {
        boolean on = call.getBoolean("on", false);
        main.post(() -> {
            bridge.getWebView().setKeepScreenOn(on);
            call.resolve();
        });
    }
}
