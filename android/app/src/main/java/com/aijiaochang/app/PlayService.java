package com.aijiaochang.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Bitmap;
import android.graphics.drawable.Icon;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.core.content.ContextCompat;

/** 后台播放：声音仍由界面播放，这里负责不让系统把软件关掉，并提供通知栏、锁屏和耳机按键的控制。 */
public class PlayService extends Service {
    interface Cmd {
        void go(String what, double at);
    }

    static class Now {
        String title = "", artist = "", album = "";
        Bitmap art;
        boolean playing;
        double pos, dur;
        float rate = 1;
    }

    static final Now now = new Now();
    static Cmd cmd;
    private static PlayService me;

    /** 界面每次有变化就调用。从没放过歌时不出现通知。 */
    static void update(Context ctx) {
        if (me != null) me.show();
        else if (now.playing) try {
            ContextCompat.startForegroundService(ctx, new Intent(ctx, PlayService.class));
        } catch (IllegalStateException ignored) {} // 软件在后台时系统可能不准启动，等回到前台再说
    }

    static void end(Context ctx) {
        if (me != null) me.stopSelf();
    }

    private MediaSession session;
    private PowerManager.WakeLock awake;
    private WifiManager.WifiLock wifi;
    private boolean front;
    private final BroadcastReceiver unplugged = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            send("pause", 0); // 拔掉耳机时暂停，不外放出来
        }
    };

    private static void send(String what, double at) {
        if (cmd != null) cmd.go(what, at);
    }

    @Override
    public void onCreate() {
        me = this;
        NotificationChannel ch = new NotificationChannel("play", "正在播放", NotificationManager.IMPORTANCE_LOW);
        ch.setShowBadge(false);
        getSystemService(NotificationManager.class).createNotificationChannel(ch);
        session = new MediaSession(this, "AI-SING");
        session.setCallback(new MediaSession.Callback() {
            @Override
            public void onPlay() {
                send("play", 0);
            }

            @Override
            public void onPause() {
                send("pause", 0);
            }

            @Override
            public void onSkipToNext() {
                send("next", 0);
            }

            @Override
            public void onSkipToPrevious() {
                send("prev", 0);
            }

            @Override
            public void onSeekTo(long ms) {
                send("seek", ms / 1000.0);
            }

            @Override
            public void onStop() {
                send("pause", 0);
            }
        });
        session.setActive(true);
        awake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "aijc:play");
        wifi = ((WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE)).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "aijc:play");
        awake.setReferenceCounted(false);
        wifi.setReferenceCounted(false);
        ContextCompat.registerReceiver(this, unplugged, new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    @Override
    public int onStartCommand(Intent i, int flags, int id) {
        String what = i == null ? null : i.getAction();
        if ("close".equals(what)) {
            send("pause", 0);
            stopSelf();
            return START_NOT_STICKY;
        }
        if (what != null) send(what, 0);
        front = false;
        show();
        return START_NOT_STICKY;
    }

    private Notification.Action button(String what, int icon, String name) {
        PendingIntent p = PendingIntent.getService(this, what.hashCode(), new Intent(this, PlayService.class).setAction(what), PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Action.Builder(Icon.createWithResource(this, icon), name, p).build();
    }

    private void show() {
        session.setMetadata(new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, now.title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, now.artist)
            .putString(MediaMetadata.METADATA_KEY_ALBUM, now.album)
            .putLong(MediaMetadata.METADATA_KEY_DURATION, now.dur > 0 ? (long) (now.dur * 1000) : -1)
            .putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, now.art)
            .build());
        session.setPlaybackState(new PlaybackState.Builder()
            .setActions(PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_SEEK_TO)
            .setState(now.playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED, (long) (now.pos * 1000), now.playing ? now.rate : 0)
            .build());
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE);
        PendingIntent close = PendingIntent.getService(this, 1, new Intent(this, PlayService.class).setAction("close"), PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(this, "play")
            .setSmallIcon(R.drawable.ic_note)
            .setContentTitle(now.title)
            .setContentText(now.artist)
            .setLargeIcon(now.art)
            .setContentIntent(open)
            .setDeleteIntent(close)
            .setShowWhen(false)
            .setOngoing(now.playing)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .addAction(button("prev", R.drawable.ic_prev, "上一首"))
            .addAction(now.playing ? button("pause", R.drawable.ic_pause, "暂停") : button("play", R.drawable.ic_play, "播放"))
            .addAction(button("next", R.drawable.ic_next, "下一首"))
            .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0, 1, 2))
            .build();
        if (now.playing) {
            awake.acquire(4 * 3600 * 1000L);
            wifi.acquire();
        } else {
            if (awake.isHeld()) awake.release();
            if (wifi.isHeld()) wifi.release();
        }
        if (now.playing || !front) {
            // 刚被系统启动时必须先进前台，即使马上又要暂停
            try {
                if (Build.VERSION.SDK_INT >= 29) startForeground(1, n, android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
                else startForeground(1, n);
                front = true;
            } catch (IllegalStateException e) {
                getSystemService(NotificationManager.class).notify(1, n); // 系统不准在后台转为前台服务，至少把通知更新了
            }
        }
        if (!now.playing) {
            stopForeground(STOP_FOREGROUND_DETACH); // 暂停后通知可以划掉
            getSystemService(NotificationManager.class).notify(1, n);
        }
    }

    @Override
    public void onTaskRemoved(Intent i) {
        stopSelf(); // 从最近任务里划掉软件时，一起结束
    }

    @Override
    public void onDestroy() {
        me = null;
        unregisterReceiver(unplugged);
        if (awake.isHeld()) awake.release();
        if (wifi.isHeld()) wifi.release();
        session.release();
        getSystemService(NotificationManager.class).cancel(1);
    }

    @Override
    public IBinder onBind(Intent i) {
        return null;
    }
}
