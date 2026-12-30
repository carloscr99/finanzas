package io.github.carloscr99.finanzas;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;

import com.google.androidbrowserhelper.trusted.LauncherActivity;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Envía las compras al buzón de Firestore con el mismo protocolo que el atajo de iPhone (README, «Registro automático
 * de compras»): canjea la credencial por un token y crea el recibo. Finanzas lo convierte en movimiento al sincronizar.
 */
final class PurchaseSender {
    private PurchaseSender() {}

    /** Un solo hilo: la cola de pendientes nunca se toca desde dos sitios a la vez. */
    static final ExecutorService IO = Executors.newSingleThreadExecutor();
    private static final String CHANNEL = "gastos";

    static void enqueue(Context context, String id, String date, String description, long amountCents) {
        Context app = context.getApplicationContext();
        IO.execute(() -> {
            Store store = new Store(app);
            try {
                JSONObject item = new JSONObject().put("id", id).put("date", date)
                        .put("description", description).put("amountCents", amountCents);
                store.setQueue(store.queue().put(item));
            } catch (JSONException e) {
                store.log("No se pudo guardar la compra: " + e.getMessage());
            }
            flush(app);
        });
    }

    static void flushAsync(Context context) {
        Context app = context.getApplicationContext();
        IO.execute(() -> flush(app));
    }

    private static void flush(Context app) {
        Store store = new Store(app);
        JSONArray queue = store.queue();
        if (queue.length() == 0) return;
        if (!store.isLinked()) {
            store.log("Hay " + queue.length() + " compra(s) sin enviar: falta vincular este móvil.");
            return;
        }
        String idToken;
        try {
            idToken = idToken(store);
        } catch (IOException e) {
            store.log("Sin conexión: " + queue.length() + " compra(s) pendiente(s) de enviar.");
            return;
        } catch (Exception e) {
            store.log("La vinculación ya no es válida (" + e.getMessage() + "). Vuelve a vincular desde Ajustes de Finanzas.");
            return;
        }
        JSONArray remaining = new JSONArray();
        for (int i = 0; i < queue.length(); i++) {
            JSONObject item = queue.optJSONObject(i);
            if (item == null) continue;
            String what = item.optString("description") + " · " + euros(item.optLong("amountCents"));
            try {
                int code = createReceipt(store, idToken, item);
                if (code == 200) {
                    store.log("Enviado: " + what);
                    notifySaved(app, item);
                } else if (code == 409) {
                    store.log("Ya estaba enviado: " + what);
                } else if (code == 429 || code >= 500) {
                    remaining.put(item);
                    store.log("El servidor no responde (" + code + "), se reintentará: " + what);
                } else {
                    store.log("Rechazado por Firebase (" + code + "), no se reintenta: " + what);
                }
            } catch (IOException e) {
                remaining.put(item);
                store.log("Sin conexión, se reintentará: " + what);
            } catch (JSONException e) {
                store.log("Compra con datos no válidos, descartada: " + what);
            }
        }
        store.setQueue(remaining);
    }

    private static String idToken(Store store) throws IOException, JSONException {
        String form = "grant_type=refresh_token&refresh_token=" + URLEncoder.encode(store.refreshToken(), "UTF-8");
        Response r = post(store.refreshUrl(), "application/x-www-form-urlencoded", form, null);
        if (r.code != 200) throw new JSONException("respuesta " + r.code);
        JSONObject o = new JSONObject(r.body);
        String next = o.optString("refresh_token");
        if (!next.isEmpty() && !next.equals(store.refreshToken())) store.setRefreshToken(next);
        return o.getString("id_token");
    }

    private static int createReceipt(Store store, String idToken, JSONObject item) throws IOException, JSONException {
        JSONObject fields = new JSONObject()
                .put("status", new JSONObject().put("stringValue", "pending"))
                .put("accountId", new JSONObject().put("stringValue", store.accountId()))
                .put("date", new JSONObject().put("stringValue", item.getString("date")))
                .put("description", new JSONObject().put("stringValue", item.getString("description")))
                .put("amountCents", new JSONObject().put("integerValue", String.valueOf(item.getLong("amountCents"))))
                .put("currency", new JSONObject().put("stringValue", "EUR"));
        String url = store.purchaseUrl() + "?documentId=" + URLEncoder.encode(item.getString("id"), "UTF-8");
        return post(url, "application/json", new JSONObject().put("fields", fields).toString(), idToken).code;
    }

    private static final class Response {
        final int code;
        final String body;

        Response(int code, String body) {
            this.code = code;
            this.body = body;
        }
    }

    private static Response post(String url, String contentType, String body, String bearer) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setConnectTimeout(15000);
            c.setReadTimeout(15000);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", contentType);
            if (bearer != null) c.setRequestProperty("Authorization", "Bearer " + bearer);
            try (OutputStream out = c.getOutputStream()) {
                out.write(body.getBytes(StandardCharsets.UTF_8));
            }
            int code = c.getResponseCode();
            InputStream in = code < 400 ? c.getInputStream() : c.getErrorStream();
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            if (in != null) {
                try (InputStream s = in) {
                    byte[] chunk = new byte[4096];
                    for (int n; (n = s.read(chunk)) > 0; ) buf.write(chunk, 0, n);
                }
            }
            return new Response(code, buf.toString("UTF-8"));
        } finally {
            c.disconnect();
        }
    }

    static String euros(long cents) {
        return String.format(Locale.ROOT, "%d,%02d €", cents / 100, cents % 100);
    }

    /** Aviso propio «Gasto anotado». Si el usuario no ha permitido los avisos de esta app, Android lo descarta sin más. */
    private static void notifySaved(Context app, JSONObject item) {
        NotificationManager nm = app.getSystemService(NotificationManager.class);
        if (nm == null) return;
        nm.createNotificationChannel(new NotificationChannel(CHANNEL, app.getString(R.string.channel_name), NotificationManager.IMPORTANCE_DEFAULT));
        PendingIntent open = PendingIntent.getActivity(app, 0, new Intent(app, LauncherActivity.class), PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(app, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_payment)
                .setContentTitle("Gasto anotado")
                .setContentText(item.optString("description") + " · " + euros(item.optLong("amountCents")))
                .setContentIntent(open)
                .setAutoCancel(true)
                .build();
        try {
            nm.notify(item.optString("id").hashCode(), n);
        } catch (SecurityException ignored) {
        }
    }
}
