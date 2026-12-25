package com.aijiaochang.app;

import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private Host host;

    @Override
    protected void onCreate(Bundle state) {
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        registerPlugin(Host.class);
        super.onCreate(state);
        EdgeToEdge.enable(this);
        // 手机上只用竖屏，平板可以横过来
        if (getResources().getConfiguration().smallestScreenWidthDp < 600) setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        if (bridge == null) return; // 手机上没有可用的 WebView
        host = (Host) bridge.getPlugin("Host").getInstance();
        // 界面画好以前一直显示启动画面，最多等 4 秒
        long until = System.currentTimeMillis() + 4000;
        splash.setKeepOnScreenCondition(() -> !host.shown && System.currentTimeMillis() < until);
        // 状态栏和手势条底下也铺满背景，留白由界面自己加；打字时把界面顶到键盘上面
        ViewCompat.setOnApplyWindowInsetsListener(findViewById(android.R.id.content), (v, in) -> {
            int kinds = WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout();
            Insets bars = in.getInsets(kinds);
            boolean typing = in.isVisible(WindowInsetsCompat.Type.ime());
            v.setPadding(0, 0, 0, typing ? in.getInsets(WindowInsetsCompat.Type.ime()).bottom : 0);
            host.room(bars.top, bars.right, typing ? 0 : bars.bottom, bars.left);
            return new WindowInsetsCompat.Builder(in).setInsets(kinds, Insets.NONE).setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE).build();
        });
        // 切到别的应用后，界面进程不能被系统降级，否则后台放歌会断
        bridge.getWebView().setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        bridge.getWebView().setOverScrollMode(WebView.OVER_SCROLL_NEVER);
        // 返回键交给界面：先关弹窗，再退一页，都没有时才回桌面
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                host.tell("back", null);
            }
        });
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (host != null) host.opened(intent);
    }
}
