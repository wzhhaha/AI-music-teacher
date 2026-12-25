package com.aijiaochang.app;

import android.app.Service;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Message;
import android.os.Messenger;
import android.os.Process;
import com.k2fsa.sherpa.onnx.OfflineRecognizer;
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig;
import com.k2fsa.sherpa.onnx.OfflineStream;
import java.io.File;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;

/** 本机听写，在单独的进程里跑：进程一结束，占的几百 MB 内存就全部还给手机。 */
public class EarService extends Service {
    private final HandlerThread thread = new HandlerThread("ear");
    private Messenger box;
    private OfflineRecognizer ear;
    private String tuned = "";

    @Override
    public void onCreate() {
        thread.start();
        box = new Messenger(new Handler(thread.getLooper(), this::handle));
    }

    @Override
    public IBinder onBind(Intent intent) {
        return box.getBinder();
    }

    @Override
    public void onDestroy() {
        Process.killProcess(Process.myPid());
    }

    private boolean handle(Message m) {
        Bundle back = new Bundle();
        try {
            back.putString("text", hear(m.getData().getString("dir"), m.getData().getString("lang"), new File(m.getData().getString("wav"))));
        } catch (Throwable e) {
            back.putString("error", String.valueOf(e.getMessage()));
        }
        try {
            Message r = Message.obtain(null, m.what);
            r.setData(back);
            m.replyTo.send(r);
        } catch (android.os.RemoteException ignored) {}
        return true;
    }

    private String hear(String dir, String lang, File wav) throws Exception {
        if (ear == null || !tuned.equals(lang)) {
            OfflineRecognizerConfig c = new OfflineRecognizerConfig();
            c.getModelConfig().getSenseVoice().setModel(dir + "/model.int8.onnx");
            c.getModelConfig().getSenseVoice().setLanguage(lang);
            c.getModelConfig().getSenseVoice().setUseInverseTextNormalization(false);
            c.getModelConfig().setTokens(dir + "/tokens.txt");
            c.getModelConfig().setNumThreads(Math.max(1, Math.min(4, Runtime.getRuntime().availableProcessors() / 2)));
            c.getModelConfig().setDebug(false);
            // 换语言时不用重新载入，否则每种语言各占一份内存
            if (ear == null) ear = new OfflineRecognizer(null, c);
            else ear.setConfig(c);
            tuned = lang;
        }
        ByteBuffer b = ByteBuffer.wrap(Files.readAllBytes(wav.toPath())).order(ByteOrder.LITTLE_ENDIAN);
        b.position(44);
        float[] pcm = new float[b.remaining() / 2];
        for (int i = 0; i < pcm.length; i++) pcm[i] = b.getShort() / 32768f;
        OfflineStream s = ear.createStream();
        try {
            s.acceptWaveform(pcm, 16000);
            ear.decode(s);
            return ear.getResult(s).getText().trim();
        } finally {
            s.release();
        }
    }
}
