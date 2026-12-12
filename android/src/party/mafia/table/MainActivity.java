package party.mafia.table;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.*;
import android.provider.MediaStore;
import android.speech.tts.TextToSpeech;
import android.util.Base64;
import android.view.WindowManager;
import android.webkit.*;
import android.widget.Toast;
import org.json.JSONObject;
import java.io.OutputStream;
import java.util.*;
import java.util.regex.*;

/** Friend app: takes the host's link and shows that one table. The game itself always comes from the host, so this rarely needs updating. */
public class MainActivity extends Activity {
    static final String DOOR = "file:///android_asset/door.html";
    WebView web; SharedPreferences prefs; String home, error = "", invite; PermissionRequest waiting; TextToSpeech tts; volatile boolean ttsReady;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setVolumeControlStream(android.media.AudioManager.STREAM_MUSIC);
        prefs = getSharedPreferences("app", MODE_PRIVATE);
        tts = new TextToSpeech(this, s -> ttsReady = s == TextToSpeech.SUCCESS);
        web = new WebView(this); web.setBackgroundColor(0xFF090B16); setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowContentAccess(false); s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if (inside(r.getUrl())) return false;
                if (r.isForMainFrame() && "https".equals(r.getUrl().getScheme()))
                    try { startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl())); } catch (ActivityNotFoundException e) { }
                return true;      // nothing but the table opens in here
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame() && inside(r.getUrl())) door("Could not reach that table. Ask your host if it is still open.");
            }
            @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse e) {
                if (r.isForMainFrame() && inside(r.getUrl())) door("That table has closed. Ask your host for a new link.");
            }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { recreate(); return true; }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest r) { runOnUiThread(() -> allow(r)); }
            @Override public boolean onConsoleMessage(ConsoleMessage m) {
                android.util.Log.println(m.messageLevel() == ConsoleMessage.MessageLevel.ERROR ? 6 : 4, "MafiaWeb", m.message() + " @" + m.lineNumber()); return true;
            }
        });
        read(getIntent()); door("");
    }

    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i); read(i); if (invite == null) return;
        if (home == null) { door(""); return; }
        new AlertDialog.Builder(this).setMessage("Leave this table and open the new invite?").setPositiveButton("Open", (d, w) -> door(""))
            .setNegativeButton("Stay", (d, w) -> invite = null).show();
    }

    /** An invite only fills in the box. The player still has to press Join, so a web page cannot open the camera by itself. */
    void read(Intent i) {
        String t = Intent.ACTION_SEND.equals(i.getAction()) ? i.getStringExtra(Intent.EXTRA_TEXT) : i.getDataString();
        if (t == null) return;
        if (t.startsWith("mafia://")) t = "https://" + t.substring(8);
        Uri u = parse(t); if (u != null) invite = u.toString();
    }

    static Uri parse(String raw) {
        if (raw == null) return null;
        Matcher m = Pattern.compile("https?://[^\\s\"<>]+", Pattern.CASE_INSENSITIVE).matcher(raw);
        String t = m.find() ? m.group() : raw.trim().matches("[A-Za-z0-9.-]+\\.[A-Za-z]{2,}(/\\S*)?") ? "https://" + raw.trim() : null;
        if (t == null) return null;
        Uri u = Uri.parse(t).normalizeScheme();
        boolean ok = u.getHost() != null && u.getUserInfo() == null && ("https".equals(u.getScheme()) || "http".equals(u.getScheme()) && "localhost".equals(u.getHost()));
        return ok ? u : null;
    }
    static String origin(Uri u) { return u.getScheme() + "://" + u.getAuthority(); }
    boolean inside(Uri u) { return home != null && u.getAuthority() != null && home.equals(origin(u)); }

    // addJavascriptInterface takes effect on the next load, so each page only ever gets its own bridge.
    void door(String err) {
        home = null; error = err; web.removeJavascriptInterface("MafiaApp"); web.addJavascriptInterface(new Door(), "MafiaDoor"); web.loadUrl(DOOR);
    }
    void go(Uri u) {
        home = origin(u); invite = null; prefs.edit().putString("link", u.toString()).apply();
        web.removeJavascriptInterface("MafiaDoor"); web.addJavascriptInterface(new Table(), "MafiaApp"); web.loadUrl(u.toString());
    }

    class Door {
        @JavascriptInterface public void ready() { runOnUiThread(() -> web.evaluateJavascript("fill(" + JSONObject.quote(invite != null ? invite : prefs.getString("link", "")) + "," + JSONObject.quote(error) + ")", null)); }
        @JavascriptInterface public String join(String raw) {
            Uri u = parse(raw); if (u == null) return "Paste the full https link your host sent you.";
            runOnUiThread(() -> go(u)); return "Opening the table...";
        }
        @JavascriptInterface public String paste() {
            ClipData c = ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).getPrimaryClip();
            Uri u = c == null || c.getItemCount() == 0 ? null : parse(String.valueOf(c.getItemAt(0).coerceToText(MainActivity.this)));
            return u == null ? "" : u.toString();
        }
    }

    class Table {
        @JavascriptInterface public void speak(String text, float pitch, float rate) {
            if (!ttsReady || text == null) return; tts.setPitch(pitch); tts.setSpeechRate(rate);
            tts.speak(text.substring(0, Math.min(400, text.length())), TextToSpeech.QUEUE_FLUSH, null, "line");
        }
        @JavascriptInterface public void hush() { if (ttsReady) tts.stop(); }
        @JavascriptInterface public void share(String link) {
            runOnUiThread(() -> startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "Join my Mafia table: " + link), "Invite friends")));
        }
        @JavascriptInterface public void saveImage(String b64) {
            String msg = "Saved to your Pictures";
            if (Build.VERSION.SDK_INT < 29) msg = "Saving needs Android 10 or newer. Take a screenshot instead.";
            else try {
                byte[] png = Base64.decode(b64, Base64.DEFAULT); ContentValues v = new ContentValues();
                v.put(MediaStore.Images.Media.DISPLAY_NAME, "mafia-result-" + System.currentTimeMillis() + ".png"); v.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
                Uri u = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
                try (OutputStream o = getContentResolver().openOutputStream(u)) { o.write(png); }
            } catch (Exception e) { msg = "Could not save the picture"; }
            String m = msg; runOnUiThread(() -> Toast.makeText(MainActivity.this, m, Toast.LENGTH_LONG).show());
        }
    }

    // Camera and microphone: only for the table the player joined, and only after Android's own prompt.
    void allow(PermissionRequest r) {
        if (!inside(r.getOrigin())) { r.deny(); return; }
        List<String> need = new ArrayList<>();
        for (String x : r.getResources()) { String p = needs(x); if (p != null && checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) need.add(p); }
        if (need.isEmpty()) { grant(r); return; }
        waiting = r; requestPermissions(need.toArray(new String[0]), 1);
    }
    static String needs(String res) {
        return PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res) ? Manifest.permission.CAMERA : PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res) ? Manifest.permission.RECORD_AUDIO : null;
    }
    void grant(PermissionRequest r) {
        List<String> ok = new ArrayList<>();
        for (String x : r.getResources()) { String p = needs(x); if (p != null && checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED) ok.add(x); }
        if (ok.isEmpty()) r.deny(); else r.grant(ok.toArray(new String[0]));
    }
    @Override public void onRequestPermissionsResult(int c, String[] p, int[] g) { if (waiting != null) { grant(waiting); waiting = null; } }

    @Override public void onBackPressed() {
        if (home == null) { super.onBackPressed(); return; }
        new AlertDialog.Builder(this).setMessage("Leave the table?").setPositiveButton("Leave", (d, w) -> door("")).setNegativeButton("Stay", null).show();
    }
    @Override protected void onDestroy() { tts.shutdown(); web.destroy(); super.onDestroy(); }
}
