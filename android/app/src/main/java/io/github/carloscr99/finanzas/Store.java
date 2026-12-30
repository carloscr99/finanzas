package io.github.carloscr99.finanzas;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.net.URI;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.TreeMap;

/** Datos privados de la captura: vinculación, apps vigiladas, compras pendientes de enviar y registro. */
final class Store {
    static final String WALLET = "com.google.android.apps.walletnfcrel";
    private static final int LOG_LINES = 40;
    private final SharedPreferences prefs;

    Store(Context context) {
        prefs = context.getApplicationContext().getSharedPreferences("captura", Context.MODE_PRIVATE);
    }

    // ---- Vinculación (el archivo mis-finanzas-compras.json que descarga la web en Ajustes) ----
    boolean isLinked() {
        return !refreshToken().isEmpty() && !purchaseUrl().isEmpty();
    }

    String refreshUrl() { return prefs.getString("refreshUrl", ""); }
    String purchaseUrl() { return prefs.getString("purchaseUrl", ""); }
    String accountId() { return prefs.getString("accountId", ""); }
    String refreshToken() { return prefs.getString("refreshToken", ""); }

    void setRefreshToken(String token) {
        prefs.edit().putString("refreshToken", token).apply();
    }

    /** Guarda la vinculación. Solo acepta direcciones de Google: el archivo lleva una credencial y no debe enviarse a otro sitio. */
    void importConfig(String json) throws JSONException {
        JSONObject o = new JSONObject(json);
        String refreshUrl = o.getString("refreshUrl"), purchaseUrl = o.getString("purchaseUrl");
        String accountId = o.getString("accountId"), refreshToken = o.getString("refreshToken");
        if (!hostIs(refreshUrl, "securetoken.googleapis.com") || !hostIs(purchaseUrl, "firestore.googleapis.com")
                || !purchaseUrl.endsWith("/applePayPurchases") || accountId.isEmpty() || refreshToken.isEmpty()) {
            throw new JSONException("El archivo no es una vinculación de Finanzas válida.");
        }
        prefs.edit().putString("refreshUrl", refreshUrl).putString("purchaseUrl", purchaseUrl)
                .putString("accountId", accountId).putString("refreshToken", refreshToken).apply();
    }

    void unlink() {
        prefs.edit().remove("refreshUrl").remove("purchaseUrl").remove("accountId").remove("refreshToken").apply();
    }

    private static boolean hostIs(String url, String host) {
        try {
            URI u = URI.create(url);
            return "https".equals(u.getScheme()) && host.equals(u.getHost());
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    // ---- Apps cuyos avisos se leen ----
    Set<String> enabledApps() {
        Set<String> def = new HashSet<>();
        def.add(WALLET);
        return new HashSet<>(prefs.getStringSet("enabledApps", def));
    }

    void setAppEnabled(String pkg, boolean enabled) {
        Set<String> apps = enabledApps();
        if (enabled) apps.add(pkg); else apps.remove(pkg);
        prefs.edit().putStringSet("enabledApps", apps).apply();
    }

    /** Apps que han mostrado algún aviso con un gasto en euros: se ofrecen en Ajustes para activarlas. Solo se guarda su nombre. */
    TreeMap<String, String> detectedApps() {
        TreeMap<String, String> out = new TreeMap<>();
        try {
            JSONObject o = new JSONObject(prefs.getString("detectedApps", "{}"));
            for (java.util.Iterator<String> it = o.keys(); it.hasNext(); ) {
                String k = it.next();
                out.put(k, o.optString(k, k));
            }
        } catch (JSONException ignored) {
        }
        return out;
    }

    void noteDetected(String pkg, String label) {
        TreeMap<String, String> apps = detectedApps();
        if (label.equals(apps.get(pkg))) return;
        apps.put(pkg, label);
        prefs.edit().putString("detectedApps", new JSONObject(apps).toString()).apply();
    }

    // ---- Compras pendientes de enviar ----
    JSONArray queue() {
        try {
            return new JSONArray(prefs.getString("queue", "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    void setQueue(JSONArray queue) {
        prefs.edit().putString("queue", queue.toString()).apply();
    }

    // ---- Registro (lo más reciente primero) ----
    JSONArray logLines() {
        try {
            return new JSONArray(prefs.getString("log", "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    synchronized void log(String message) {
        JSONArray old = logLines(), next = new JSONArray();
        next.put(new SimpleDateFormat("dd/MM HH:mm", Locale.ROOT).format(new Date()) + " · " + message);
        for (int i = 0; i < old.length() && i < LOG_LINES - 1; i++) next.put(old.optString(i));
        prefs.edit().putString("log", next.toString()).apply();
    }

    void clearLog() {
        prefs.edit().remove("log").apply();
    }
}
