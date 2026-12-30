package io.github.carloscr99.finanzas;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.View;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import com.google.androidbrowserhelper.trusted.LauncherActivity;

import org.json.JSONArray;
import org.json.JSONException;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/** «Finanzas · Pagos»: vinculación con la cuenta, permiso de lectura de avisos, apps vigiladas, prueba y registro. */
public class SettingsActivity extends Activity {
    private static final int PICK_CONFIG = 1;
    private static final int ASK_NOTIFICATIONS = 2;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private LinearLayout root;
    private Store store;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        store = new Store(this);
        ScrollView scroll = new ScrollView(this);
        scroll.setFitsSystemWindows(true);
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(16);
        root.setPadding(pad, pad, pad, pad);
        scroll.addView(root);
        setContentView(scroll);
    }

    @Override
    protected void onResume() {
        super.onResume();
        PurchaseSender.flushAsync(this);
        render();
    }

    private void render() {
        root.removeAllViews();
        text("Al pagar con el móvil, Finanzas lee el aviso del pago y apunta el gasto en tu cuenta. Aparece en Movimientos la próxima vez que abras Finanzas.");

        heading("1. Vincular con tu cuenta");
        if (store.isLinked()) {
            text("Vinculado. Las compras se guardan en la cuenta que elegiste en Finanzas.");
            button("Desvincular este móvil", v -> { store.unlink(); render(); });
        } else {
            text("En Finanzas abre Ajustes → Registro automático de compras, pulsa «Vincular y descargar configuración» y elige aquí el archivo mis-finanzas-compras.json que se descarga.");
        }
        button(store.isLinked() ? "Cambiar el archivo de vinculación" : "Elegir mis-finanzas-compras.json", v -> pickConfig());

        heading("2. Permitir leer los avisos");
        boolean access = hasNotificationAccess();
        text(access ? "Permiso concedido." : "Falta el permiso. Pulsa el botón y activa «Captura de pagos de Finanzas».");
        button("Abrir el acceso a notificaciones", v -> startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)));

        heading("3. Apps de pago que se vigilan");
        text("Solo se leen los avisos de las apps marcadas. Las demás que muestren un pago en euros aparecerán aquí para que las actives.");
        Set<String> enabled = store.enabledApps();
        Map<String, String> apps = new TreeMap<>(store.detectedApps());
        if (!apps.containsKey(Store.WALLET)) apps.put(Store.WALLET, "Google Wallet");
        for (String pkg : enabled) if (!apps.containsKey(pkg)) apps.put(pkg, pkg);
        for (Map.Entry<String, String> app : apps.entrySet()) {
            CheckBox box = new CheckBox(this);
            box.setText(app.getValue());
            box.setChecked(enabled.contains(app.getKey()));
            box.setOnCheckedChangeListener((b, on) -> store.setAppEnabled(app.getKey(), on));
            root.addView(box);
        }

        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            heading("Aviso «Gasto anotado»");
            text("Para que el móvil te confirme cada gasto apuntado.");
            button("Permitir avisos de Finanzas", v -> requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, ASK_NOTIFICATIONS));
        }

        heading("4. Probar");
        text("Envía una compra de prueba de 0,01 € a tu cuenta. Después bórrala en Movimientos.");
        button("Enviar compra de prueba", v -> sendTest());

        int pending = store.queue().length();
        if (pending > 0) {
            heading("Pendientes de enviar: " + pending);
            button("Reintentar ahora", v -> { PurchaseSender.flushAsync(this); refreshSoon(); });
        }

        heading("Registro");
        JSONArray log = store.logLines();
        if (log.length() == 0) text("Todavía no se ha leído ningún aviso.");
        for (int i = 0; i < log.length(); i++) text(log.optString(i));
        if (log.length() > 0) button("Borrar el registro", v -> { store.clearLog(); render(); });

        button("Abrir Finanzas", v -> startActivity(new Intent(this, LauncherActivity.class)));
    }

    private void sendTest() {
        if (!store.isLinked()) {
            toast("Primero vincula este móvil (paso 1).");
            return;
        }
        Date now = new Date();
        String id = "android-prueba-" + new SimpleDateFormat("yyyyMMddHHmmssSSS", Locale.ROOT).format(now);
        PurchaseSender.enqueue(this, id, new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(now), "Compra de prueba", 1);
        toast("Enviando…");
        refreshSoon();
    }

    private void pickConfig() {
        Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        pick.addCategory(Intent.CATEGORY_OPENABLE);
        pick.setType("*/*");
        startActivityForResult(pick, PICK_CONFIG);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != PICK_CONFIG || resultCode != RESULT_OK || data == null || data.getData() == null) return;
        try {
            store.importConfig(read(data.getData()));
            toast("Móvil vinculado.");
            PurchaseSender.flushAsync(this);
        } catch (IOException | JSONException e) {
            toast("No se ha podido leer la vinculación: " + e.getMessage());
        }
        render();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        render();
    }

    private String read(Uri uri) throws IOException {
        try (InputStream in = getContentResolver().openInputStream(uri)) {
            if (in == null) throw new IOException("archivo vacío");
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] chunk = new byte[4096];
            for (int n; (n = in.read(chunk)) > 0; ) {
                buf.write(chunk, 0, n);
                if (buf.size() > 64 * 1024) throw new IOException("el archivo es demasiado grande");
            }
            return buf.toString("UTF-8");
        }
    }

    private boolean hasNotificationAccess() {
        String listeners = Settings.Secure.getString(getContentResolver(), "enabled_notification_listeners");
        return listeners != null && listeners.contains(getPackageName() + "/");
    }

    /** El envío va en segundo plano: se repinta un par de veces para que el registro muestre el resultado. */
    private void refreshSoon() {
        handler.postDelayed(this::render, 2500);
        handler.postDelayed(this::render, 8000);
    }

    @Override
    protected void onPause() {
        handler.removeCallbacksAndMessages(null);
        super.onPause();
    }

    private void heading(String s) {
        TextView v = new TextView(this);
        v.setText(s);
        v.setTextSize(18);
        v.setTypeface(Typeface.DEFAULT_BOLD);
        v.setPadding(0, dp(22), 0, dp(6));
        root.addView(v);
    }

    private void text(String s) {
        TextView v = new TextView(this);
        v.setText(s);
        v.setTextSize(15);
        v.setTextIsSelectable(true);
        v.setPadding(0, dp(3), 0, dp(3));
        root.addView(v);
    }

    private void button(String label, View.OnClickListener action) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setOnClickListener(action);
        root.addView(b);
    }

    private void toast(String s) {
        Toast.makeText(this, s, Toast.LENGTH_LONG).show();
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
