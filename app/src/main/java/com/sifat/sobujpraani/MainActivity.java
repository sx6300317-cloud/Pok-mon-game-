package com.sifat.sobujpraani;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.WebViewAssetLoader;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final int REQ_MIC = 71;

    private WebView web;
    private PermissionRequest pendingMic;
    private HostServer host;

    private void js(final String code) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (web != null) web.evaluateJavascript(code, null);
            }
        });
    }

    /** গেম পেজ (JavaScript) এই নামে ফোনের ভেতরের সার্ভার চালায়: window.GtiHost */
    private class Bridge {
        @android.webkit.JavascriptInterface
        public String start(int port) {
            if (host == null) {
                host = new HostServer(new HostServer.Listener() {
                    @Override
                    public void onOpen(int id) {
                        js("window.__hostEv&&window.__hostEv(" + id + ",'open')");
                    }

                    @Override
                    public void onMessage(int id, String text) {
                        js("window.__hostEv&&window.__hostEv(" + id + ",'msg'," + JSONObject.quote(text) + ")");
                    }

                    @Override
                    public void onClose(int id) {
                        js("window.__hostEv&&window.__hostEv(" + id + ",'close')");
                    }
                });
            }
            return host.start(port);
        }

        /** 1 = landscape (game), 0 = free rotation (menu) */
        @android.webkit.JavascriptInterface
        public void orient(final int mode) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    setRequestedOrientation(mode == 1
                            ? android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                            : android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                }
            });
        }

        @android.webkit.JavascriptInterface
        public void send(int id, String text) {
            if (host != null) host.send(id, text);
        }

        @android.webkit.JavascriptInterface
        public void close(int id) {
            if (host != null) host.close(id);
        }

        @android.webkit.JavascriptInterface
        public String ips() {
            return new JSONArray(HostServer.localIps()).toString();
        }

        @android.webkit.JavascriptInterface
        public void scan(final int port) {
            new Thread(new Runnable() {
                @Override
                public void run() {
                    List<String> l = HostServer.findHosts(port);
                    js("window.__scanDone&&window.__scanDone(" + new JSONArray(l).toString() + ")");
                }
            }).start();
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 28) {
            getWindow().getAttributes().layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }

        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        // Keep the game's own colours: no forced/algorithmic dark mode, GPU layer for smooth drawing
        if (Build.VERSION.SDK_INT >= 33) s.setAlgorithmicDarkeningAllowed(false);
        else if (Build.VERSION.SDK_INT >= 29) s.setForceDark(WebSettings.FORCE_DARK_OFF);
        web.setLayerType(View.LAYER_TYPE_HARDWARE, null);

        // গেম https://appassets… ঠিকানা থেকে চলে, তাই মাইক্রোফোন ও সেভ ঠিকমতো কাজ করে
        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .setDomain(HOST)
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        web.addJavascriptInterface(new Bridge(), "GtiHost");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return loader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if (HOST.equals(u.getHost())) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception ignored) { }
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        handleMic(request);
                    }
                });
            }
        });

        if (savedInstanceState != null) {
            web.restoreState(savedInstanceState);
        } else {
            web.loadUrl("https://" + HOST + "/assets/index.html");
        }
    }

    private void handleMic(PermissionRequest request) {
        ArrayList<String> need = new ArrayList<>();
        for (String r : request.getResources()) {
            String p = permFor(r);
            if (p != null && checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED && !need.contains(p)) need.add(p);
        }
        if (need.isEmpty()) {
            grantAllowed(request);
            return;
        }
        if (pendingMic != null) pendingMic.deny();
        pendingMic = request;
        requestPermissions(need.toArray(new String[0]), REQ_MIC);
    }

    /* microphone and camera requests from the games (camera = the phone's back camera in VR mode) */
    private static String permFor(String resource) {
        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) return Manifest.permission.RECORD_AUDIO;
        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) return Manifest.permission.CAMERA;
        return null;
    }

    private void grantAllowed(PermissionRequest request) {
        ArrayList<String> ok = new ArrayList<>();
        for (String r : request.getResources()) {
            String p = permFor(r);
            if (p != null && checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED) ok.add(r);
        }
        if (ok.isEmpty()) request.deny();
        else request.grant(ok.toArray(new String[0]));
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        super.onRequestPermissionsResult(code, perms, results);
        if (code != REQ_MIC || pendingMic == null) return;
        PermissionRequest r = pendingMic;
        pendingMic = null;
        grantAllowed(r);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onPause() {
        try { web.evaluateJavascript("window.__quit&&window.__quit()", null); } catch (Exception e) { }
        web.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    public void onBackPressed() {
        // গেমের নিজস্ব মেনু আছে; ব্যাক চাপলে অ্যাপ পেছনে চলে যায়, বন্ধ হয় না
        moveTaskToBack(true);
    }

    @Override
    protected void onDestroy() {
        if (host != null) host.stop();
        if (web != null) {
            web.destroy();
        }
        super.onDestroy();
    }
}
