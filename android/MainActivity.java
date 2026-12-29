package io.github.astonikum.allworker;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.webkit.*;
import android.widget.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private SharedPreferences prefs;
    private WebView panel;
    private String address;
    private ValueCallback<Uri[]> picker;
    private PermissionRequest mic;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = Server.prefs(this);
        address = prefs.getString("address", "");
        if (address.isEmpty() || Server.cookie(address) == null) login();
        else openPanel(getIntent());
    }

    private void content(View view) {
        FrameLayout frame = new FrameLayout(this);
        frame.addView(view);
        frame.setOnApplyWindowInsetsListener((v,i) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets insets = i.getInsets(android.view.WindowInsets.Type.systemBars() |
                    android.view.WindowInsets.Type.displayCutout() | android.view.WindowInsets.Type.ime());
                v.setPadding(insets.left,insets.top,insets.right,insets.bottom);
            } else v.setPadding(i.getSystemWindowInsetLeft(),i.getSystemWindowInsetTop(),
                         i.getSystemWindowInsetRight(),i.getSystemWindowInsetBottom());
            return i;
        });
        setContentView(frame);
    }

    private void login() {
        Alerts.disable(this);
        WebView previous = panel;
        panel = null;
        View form = getLayoutInflater().inflate(R.layout.login, null);
        content(form);
        if (previous != null) previous.destroy();
        EditText server = form.findViewById(R.id.server);
        EditText user = form.findViewById(R.id.user);
        EditText password = form.findViewById(R.id.password);
        Button submit = form.findViewById(R.id.login);
        TextView error = form.findViewById(R.id.error);
        server.setText(address);
        password.setOnEditorActionListener((v, action, event) ->
            action == EditorInfo.IME_ACTION_DONE && submit.performClick());
        submit.setOnClickListener(v -> {
            if (!submit.isEnabled()) return;
            final String origin;
            try { origin = Server.origin(server.getText().toString()); }
            catch (IllegalArgumentException ex) {
                server.setError("Укажите HTTPS-адрес сервера и порт");
                server.requestFocus();
                return;
            }
            String name = user.getText().toString().trim();
            String secret = password.getText().toString();
            if (secret.isEmpty()) { password.setError("Введите пароль"); return; }
            submit.setEnabled(false);
            submit.setText("Подключаемся…");
            error.setVisibility(View.GONE);
            new Thread(() -> {
                String failure = "Проверьте адрес сервера и подключение";
                try {
                    HttpsURLConnection c = Server.post(origin, new JSONObject().put("op","login")
                        .put("username",name).put("password",secret), null);
                    int status = c.getResponseCode();
                    String cookie = c.getHeaderField("Set-Cookie");
                    c.disconnect();
                    if (status == 200 && cookie != null && cookie.startsWith("__Host-aw=")) {
                        runOnUiThread(() -> CookieManager.getInstance().setCookie(origin+"/", cookie, ok -> {
                            if (isFinishing() || isDestroyed()) return;
                            if (!ok) {
                                submit.setEnabled(true);
                                submit.setText("Войти");
                                error.setText("Не удалось сохранить сессию");
                                error.setVisibility(View.VISIBLE);
                                return;
                            }
                            CookieManager.getInstance().flush();
                            address = origin;
                            prefs.edit().putString("address", address).apply();
                            password.setText("");
                            openPanel(getIntent());
                        }));
                        return;
                    }
                    if (status == 401) failure = "Неверный логин или пароль";
                    if (status == 429) failure = "Повторите вход через минуту";
                } catch (javax.net.ssl.SSLException ex) {
                    failure = "Проверьте сертификат сервера";
                } catch (Exception ex) { /* Network failure */ }
                String message = failure;
                runOnUiThread(() -> {
                    submit.setText("Войти");
                    submit.setEnabled(true);
                    error.setText(message);
                    error.setVisibility(View.VISIBLE);
                });
            }).start();
        });
    }

    private boolean sameOrigin(Uri uri) {
        return uri != null && "https".equals(uri.getScheme()) &&
            address.equals("https://" + uri.getEncodedAuthority());
    }

    private String destination(Intent intent) {
        String task = intent.getStringExtra("task");
        return address + "/" + (task != null && task.matches("[a-f0-9-]{36}") ? "#task="+task : "");
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (panel != null && intent.hasExtra("task")) {
            String fragment = Uri.parse(destination(intent)).getFragment();
            if (fragment != null) panel.evaluateJavascript("location.hash="+JSONObject.quote(fragment),null);
        }
    }

    private void openPanel(Intent intent) {
        panel = new WebView(this);
        WebSettings settings = panel.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setUserAgentString(settings.getUserAgentString()+" Allworker/1");
        panel.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest request) {
                return !sameOrigin(request.getUrl());
            }
            @Override public void onReceivedError(WebView w, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame() && w == panel) {
                    Toast.makeText(MainActivity.this,"Сервер недоступен",Toast.LENGTH_LONG).show();
                    w.post(() -> { if (panel == w) login(); });
                }
            }
        });
        panel.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onJsPrompt(WebView w,String url,String message,String value,JsPromptResult result) {
                if (panel != w || !sameOrigin(Uri.parse(url))) { result.cancel(); return true; }
                if ("aw:login".equals(message)) {
                    result.confirm("");
                    w.post(() -> { if (panel == w) login(); });
                    return true;
                }
                if ("aw:toggle".equals(message)) {
                    if (Alerts.enabled(MainActivity.this)) Alerts.disable(MainActivity.this);
                    else if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
                        requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 2);
                    else Alerts.enable(MainActivity.this);
                }
                result.confirm(Boolean.toString(Alerts.enabled(MainActivity.this)));
                return true;
            }
            @Override public boolean onShowFileChooser(WebView w,ValueCallback<Uri[]> callback,FileChooserParams params) {
                if (picker != null) picker.onReceiveValue(null);
                picker = callback;
                startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),1);
                return true;
            }
            @Override public void onPermissionRequest(PermissionRequest request) {
                if (!sameOrigin(request.getOrigin()) || !java.util.Arrays.asList(request.getResources()).contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                    request.deny();
                    return;
                }
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED)
                    request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                else {
                    mic = request;
                    requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 3);
                }
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if (request == mic) mic = null;
            }
        });
        content(panel);
        panel.loadUrl(destination(intent));
    }

    @Override public void onRequestPermissionsResult(int code,String[] names,int[] grants) {
        super.onRequestPermissionsResult(code,names,grants);
        boolean granted = grants.length>0 && grants[0]==PackageManager.PERMISSION_GRANTED;
        if (code==2 && panel!=null && granted) {
            Alerts.enable(this);
            panel.evaluateJavascript("androidPush=true;render()",null);
        }
        if (code==3 && mic!=null) {
            if (granted) mic.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
            else mic.deny();
            mic=null;
        }
    }

    @Override protected void onActivityResult(int request,int result,Intent data) {
        super.onActivityResult(request,result,data);
        if (request==1 && picker!=null) {
            Uri file = result == RESULT_OK && data!=null ? data.getData() : null;
            picker.onReceiveValue(file!=null && "content".equals(file.getScheme()) ? new Uri[]{file}:null);
            picker=null;
        }
    }

    @Override protected void onDestroy() {
        if (panel != null) panel.destroy();
        super.onDestroy();
    }
}
