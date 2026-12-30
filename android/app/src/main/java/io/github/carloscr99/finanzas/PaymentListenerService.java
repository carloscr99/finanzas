package io.github.carloscr99.finanzas;

import android.app.Notification;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/** Lee los avisos de las apps elegidas en «Finanzas · Pagos» y manda al buzón los que describen un gasto. */
public class PaymentListenerService extends NotificationListenerService {
    /** Wallet y los bancos a veces actualizan el mismo aviso: una compra repetida en este margen se cuenta una vez. */
    private static final long DUPLICATE_WINDOW_MS = 120_000;
    private final Map<String, Long> recent = new HashMap<>();

    @Override
    public void onListenerConnected() {
        PurchaseSender.flushAsync(this);
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        try {
            handle(sbn);
        } catch (RuntimeException e) {
            new Store(this).log("Error al leer un aviso: " + e);
        }
    }

    private void handle(StatusBarNotification sbn) {
        String pkg = sbn.getPackageName();
        if (pkg == null || pkg.equals(getPackageName())) return;
        Notification n = sbn.getNotification();
        if (n == null || (n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;
        Bundle extras = n.extras;
        if (extras == null) return;
        String title = str(extras.getCharSequence(Notification.EXTRA_TITLE));
        String big = str(extras.getCharSequence(Notification.EXTRA_BIG_TEXT));
        String text = big.isEmpty() ? str(extras.getCharSequence(Notification.EXTRA_TEXT)) : big;

        Store store = new Store(this);
        PaymentParser.Payment payment = PaymentParser.parse(title, text);
        if (!store.enabledApps().contains(pkg)) {
            // De las apps no elegidas no se guarda ningún texto: solo su nombre, para poder activarlas en Ajustes.
            if (payment != null) store.noteDetected(pkg, label(pkg));
            return;
        }
        if (payment == null) {
            store.log(label(pkg) + ": aviso sin gasto · «" + title + " · " + text + "»");
            return;
        }
        long now = sbn.getPostTime() > 0 ? sbn.getPostTime() : System.currentTimeMillis();
        String key = pkg + "|" + payment.merchant.toLowerCase(Locale.ROOT) + "|" + payment.amountCents;
        synchronized (recent) {
            recent.values().removeIf(t -> Math.abs(now - t) > DUPLICATE_WINDOW_MS);
            if (recent.containsKey(key)) return;
            recent.put(key, now);
        }
        Date when = new Date(now);
        String id = "android-" + new SimpleDateFormat("yyyyMMddHHmmssSSS", Locale.ROOT).format(when)
                + "-" + String.format(Locale.ROOT, "%09d", (key.hashCode() & 0x7fffffffL) % 1_000_000_000L);
        String date = new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(when);
        store.log(label(pkg) + ": " + payment.merchant + " · " + PurchaseSender.euros(payment.amountCents) + " · «" + title + " · " + text + "»");
        PurchaseSender.enqueue(this, id, date, payment.merchant, payment.amountCents);
    }

    private String label(String pkg) {
        try {
            PackageManager pm = getPackageManager();
            return String.valueOf(pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)));
        } catch (PackageManager.NameNotFoundException e) {
            return pkg;
        }
    }

    private static String str(CharSequence s) {
        return s == null ? "" : s.toString().trim();
    }
}
