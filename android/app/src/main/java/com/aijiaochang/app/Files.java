package com.aijiaochang.app;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/** 手机上的文件：系统音乐库、用户选的文件和文件夹、软件自己的文件夹。 */
class Files {
    static final String FOLDER = "Music/AI-SING";
    private final Context ctx;
    private final ContentResolver cr;

    Files(Context ctx) {
        this.ctx = ctx;
        cr = ctx.getContentResolver();
    }

    /** 软件自己的文件用相对路径，不能跑到外面去。 */
    File own(String path) throws IOException {
        File f = new File(ctx.getFilesDir(), path).getCanonicalFile();
        if (!f.getPath().startsWith(ctx.getFilesDir().getCanonicalPath() + "/")) throw new IOException("bad path");
        return f;
    }

    private boolean content(String path) {
        return path.startsWith("content://");
    }

    ParcelFileDescriptor open(String path) throws IOException {
        if (content(path)) {
            ParcelFileDescriptor fd = cr.openFileDescriptor(Uri.parse(path), "r");
            if (fd == null) throw new FileNotFoundException(path);
            return fd;
        }
        if (path.startsWith("file://")) {
            File f = new File(Uri.parse(path).getPath()).getCanonicalFile();
            File music = ctx.getExternalFilesDir(Environment.DIRECTORY_MUSIC);
            if (music == null || !f.getPath().startsWith(music.getCanonicalPath() + "/")) throw new FileNotFoundException(path);
            return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
        }
        return ParcelFileDescriptor.open(own(path), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    /** 文件或用户选的文件夹还在不在，能不能读。 */
    boolean here(String path) {
        Uri u = Uri.parse(path);
        if (content(path) && DocumentsContract.isTreeUri(u) && !path.contains("/document/")) {
            Uri root = DocumentsContract.buildDocumentUriUsingTree(u, DocumentsContract.getTreeDocumentId(u));
            try (Cursor c = cr.query(root, new String[] { "document_id" }, null, null, null)) {
                return c != null && c.moveToFirst();
            } catch (Exception e) {
                return false;
            }
        }
        try (ParcelFileDescriptor fd = open(path)) {
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    JSObject info(String path) throws IOException {
        JSObject o = new JSObject();
        o.put("path", path);
        long size = -1, time = 0;
        String name = null;
        if (content(path)) {
            try (Cursor c = cr.query(Uri.parse(path), null, null, null, null)) {
                if (c == null || !c.moveToFirst()) throw new FileNotFoundException(path);
                name = text(c, OpenableColumns.DISPLAY_NAME);
                size = number(c, OpenableColumns.SIZE, -1);
                time = number(c, DocumentsContract.Document.COLUMN_LAST_MODIFIED, 0);
                if (time == 0) time = number(c, MediaStore.MediaColumns.DATE_MODIFIED, 0) * 1000;
            }
        } else if (path.startsWith("file://")) {
            File f = new File(Uri.parse(path).getPath());
            name = f.getName();
            time = f.lastModified();
        }
        if (size < 0) try (ParcelFileDescriptor fd = open(path)) {
            size = fd.getStatSize();
        }
        o.put("name", name == null ? path.substring(path.lastIndexOf('/') + 1) : name);
        o.put("size", size);
        o.put("mtime", time);
        return o;
    }

    private static String text(Cursor c, String col) {
        int i = c.getColumnIndex(col);
        return i < 0 || c.isNull(i) ? null : c.getString(i);
    }

    private static long number(Cursor c, String col, long or) {
        int i = c.getColumnIndex(col);
        return i < 0 || c.isNull(i) ? or : c.getLong(i);
    }

    /** 系统音乐库里的歌。铃声、提示音和不到 30 秒的录音不算。 */
    JSArray music() {
        JSArray out = new JSArray();
        Uri table = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
        String[] cols = { "_id", "_display_name", "_size", "date_modified" };
        String where = "is_music != 0 AND duration >= 30000" + (Build.VERSION.SDK_INT >= 29 ? " AND is_pending = 0" : "");
        try (Cursor c = cr.query(table, cols, where, null, "_id")) {
            while (c != null && c.moveToNext()) {
                JSObject o = new JSObject();
                o.put("path", ContentUris.withAppendedId(table, c.getLong(0)).toString());
                o.put("name", c.getString(1));
                o.put("size", c.getLong(2));
                o.put("mtime", c.getLong(3) * 1000);
                out.put(o);
            }
        }
        return out;
    }

    /** 用户选的文件夹里的所有文件，包括子文件夹。 */
    JSArray tree(Uri root) {
        JSArray out = new JSArray();
        walk(root, DocumentsContract.getTreeDocumentId(root), out);
        return out;
    }

    private void walk(Uri root, String id, JSArray out) {
        String[] cols = { "document_id", "_display_name", "mime_type", "_size", "last_modified" };
        try (Cursor c = cr.query(DocumentsContract.buildChildDocumentsUriUsingTree(root, id), cols, null, null, null)) {
            while (c != null && c.moveToNext()) {
                String name = c.getString(1);
                if (name == null || name.startsWith(".")) continue;
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(c.getString(2))) {
                    walk(root, c.getString(0), out);
                    continue;
                }
                JSObject o = new JSObject();
                o.put("path", DocumentsContract.buildDocumentUriUsingTree(root, c.getString(0)).toString());
                o.put("name", name);
                o.put("size", c.getLong(3));
                o.put("mtime", c.getLong(4));
                out.put(o);
            }
        }
    }

    /** 和电脑版一样的指纹：大小、开头 256 KB、结尾 64 KB。同一个文件在两边算出来相同，收藏和歌词才对得上。 */
    String print(String path, long size) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-1");
        md.update(String.valueOf(size).getBytes(StandardCharsets.UTF_8));
        try (ParcelFileDescriptor fd = open(path); FileInputStream in = new FileInputStream(fd.getFileDescriptor())) {
            part(md, in, 0, Math.min(262144, size));
            part(md, in, Math.max(0, size - 65536), Math.min(65536, size));
        }
        return hex(md.digest());
    }

    private static void part(MessageDigest md, FileInputStream in, long at, long len) throws IOException {
        in.getChannel().position(at);
        byte[] buf = new byte[65536];
        while (len > 0) {
            int n = in.read(buf, 0, (int) Math.min(buf.length, len));
            if (n < 0) return;
            md.update(buf, 0, n);
            len -= n;
        }
    }

    String sha256(String path) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (ParcelFileDescriptor fd = open(path); InputStream in = new FileInputStream(fd.getFileDescriptor())) {
            byte[] buf = new byte[1 << 18];
            for (int n; (n = in.read(buf)) > 0; ) md.update(buf, 0, n);
        }
        return hex(md.digest());
    }

    static String hex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(Character.forDigit((x >> 4) & 15, 16)).append(Character.forDigit(x & 15, 16));
        return s.toString();
    }

    /** 往系统音乐库里存一个文件，别的播放器也看得到，卸载软件后还在。写完调用 done，失败调用 undo。 */
    class Saving {
        final Uri uri;
        final OutputStream out;
        private final File file;

        Saving(String name, String mime) throws IOException {
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, FOLDER);
                v.put(MediaStore.MediaColumns.IS_PENDING, 1);
                file = null;
                Uri made = cr.insert(MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), v);
                if (made == null) throw new IOException("no place to save");
                // 和扫描音乐库时得到的地址写法一致，才不会当成两首歌
                uri = ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, ContentUris.parseId(made));
                out = cr.openOutputStream(uri);
            } else {
                // 安卓 9 和更早的系统，存到软件自己的音乐文件夹，不用申请写存储的权限
                File dir = ctx.getExternalFilesDir(Environment.DIRECTORY_MUSIC);
                int dot = name.lastIndexOf('.');
                File f = new File(dir, name);
                for (int n = 2; f.exists(); n++) f = new File(dir, name.substring(0, dot) + " (" + n + ")" + name.substring(dot));
                file = f;
                uri = Uri.fromFile(f);
                out = new java.io.FileOutputStream(f);
            }
        }

        void done() throws IOException {
            out.close();
            if (file != null) return;
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.IS_PENDING, 0);
            cr.update(uri, v, null, null);
        }

        void undo() {
            try {
                out.close();
            } catch (IOException ignored) {}
            remove(uri.toString());
        }
    }

    boolean remove(String path) {
        try {
            if (content(path)) return cr.delete(Uri.parse(path), null, null) > 0;
            if (path.startsWith("file://")) return new File(Uri.parse(path).getPath()).delete();
            return wipe(own(path));
        } catch (Exception e) {
            return false;
        }
    }

    static boolean wipe(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) wipe(k);
        return f.delete();
    }
}
