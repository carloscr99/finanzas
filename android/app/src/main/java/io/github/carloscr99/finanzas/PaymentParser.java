package io.github.carloscr99.finanzas;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Saca el importe y el comercio del texto de un aviso de pago. Es lógica pura (sin Android) para poder probarla.
 * Formatos previstos: Google Wallet (título = comercio, texto = "12,30 € con Visa ••1234"), avisos de banco
 * ("Compra de 12,30 € en MERCADONA") y envíos de Bizum ("Has enviado 10,00 € a Juan").
 */
public final class PaymentParser {
    private PaymentParser() {}

    public static final class Payment {
        public final long amountCents;
        public final String merchant;

        Payment(long amountCents, String merchant) {
            this.amountCents = amountCents;
            this.merchant = merchant;
        }
    }

    private static final String NUM = "(\\d[\\d.,]*\\d|\\d)";
    private static final Pattern AMOUNT_AFTER = Pattern.compile("(?<![\\d.,])" + NUM + "\\s?(?:€|EUR\\b|euros?\\b)", Pattern.CASE_INSENSITIVE);
    private static final Pattern AMOUNT_BEFORE = Pattern.compile("(?:€|EUR)\\s?" + NUM, Pattern.CASE_INSENSITIVE);
    // Dinero que entra o pagos que no se hicieron: no son gastos.
    private static final Pattern NOT_AN_EXPENSE = Pattern.compile(
            "\\b(has recibido|recibido|recibiste|te ha enviado|te han enviado|devoluci[oó]n|reembolso|abono|ingreso|n[oó]mina"
                    + "|rechazad[oa]|denegad[oa]|cancelad[oa]|anulad[oa]|no se ha podido|declined|refund)\\b",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    private static final Pattern MERCHANT_AFTER_PREPOSITION = Pattern.compile(
            "\\b(?:en|a|para)\\s+([^.,;:\\n]{2,80})", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    private static final Pattern TRAILING_NOISE = Pattern.compile(
            "\\s+(?:con (?:tu |la |su )?(?:tarjeta|visa|mastercard|cuenta)\\b.*|el \\d{1,2}[/.-]\\d{1,2}.*|a las \\d{1,2}[:.]\\d{2}.*|por (?:importe|valor) .*)$",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    /** Devuelve el pago, o null si el aviso no describe un gasto con importe en euros. */
    public static Payment parse(String title, String text) {
        String t = clean(title), body = clean(text);
        String all = (t + "\n" + body).trim();
        if (all.isEmpty() || NOT_AN_EXPENSE.matcher(all).find()) return null;
        long cents = amountCents(body);
        boolean amountInTitle = false;
        if (cents <= 0) {
            cents = amountCents(t);
            amountInTitle = cents > 0;
        }
        if (cents <= 0 || cents > 100_000_000L) return null;
        // Avisos de banco y Bizum: el comercio o el destinatario va en el texto ("… en LIDL", "… a Juan").
        String merchant = merchantAfterPreposition(body);
        // Google Wallet: el título es el comercio y el texto solo trae el importe y la tarjeta.
        if (merchant.isEmpty() && !amountInTitle && !t.isEmpty()) merchant = t;
        if (merchant.isEmpty()) merchant = merchantAfterPreposition(t);
        if (merchant.isEmpty()) merchant = stripAmounts(t.isEmpty() ? body : t);
        merchant = merchant.replaceAll("\\s+", " ").trim();
        if (merchant.isEmpty()) return null;
        if (merchant.length() > 160) merchant = merchant.substring(0, 160).trim();
        return new Payment(cents, merchant);
    }

    static long amountCents(String s) {
        Matcher m = AMOUNT_AFTER.matcher(s);
        if (m.find()) return toCents(m.group(1));
        m = AMOUNT_BEFORE.matcher(s);
        return m.find() ? toCents(m.group(1)) : -1;
    }

    /** "1.234,56", "1,234.56", "12,3", "12.30" o "1.234" -> céntimos. */
    static long toCents(String raw) {
        String n = raw.trim();
        int comma = n.lastIndexOf(','), dot = n.lastIndexOf('.');
        int decimalAt = -1;
        if (comma >= 0 && dot >= 0) {
            decimalAt = Math.max(comma, dot);
        } else if (comma >= 0) {
            if (n.length() - comma - 1 <= 2 && n.indexOf(',') == comma) decimalAt = comma;
        } else if (dot >= 0) {
            if (n.length() - dot - 1 <= 2 && n.indexOf('.') == dot) decimalAt = dot;
        }
        String whole = (decimalAt >= 0 ? n.substring(0, decimalAt) : n).replaceAll("[.,]", "");
        String frac = decimalAt >= 0 ? n.substring(decimalAt + 1) : "";
        if (whole.isEmpty() || whole.length() > 9 || frac.length() > 2) return -1;
        while (frac.length() < 2) frac += "0";
        try {
            return Long.parseLong(whole) * 100 + Long.parseLong(frac);
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    private static String merchantAfterPreposition(String s) {
        Matcher m = MERCHANT_AFTER_PREPOSITION.matcher(s);
        while (m.find()) {
            String candidate = TRAILING_NOISE.matcher(stripAmounts(m.group(1))).replaceFirst("").trim();
            // "a las 12:30", "en tu cuenta"… no son comercios.
            String low = candidate.toLowerCase(Locale.ROOT);
            if (candidate.length() >= 2 && !low.matches("^(las?|los|el|tu|su|mi)\\b.*")) return candidate;
        }
        return "";
    }

    private static String stripAmounts(String s) {
        String out = AMOUNT_AFTER.matcher(s).replaceAll(" ");
        out = AMOUNT_BEFORE.matcher(out).replaceAll(" ");
        return out.replaceAll("^[\\s:·\\-–]+|[\\s:·\\-–]+$", "").trim();
    }

    private static String clean(String s) {
        return s == null ? "" : s.replace('\u00a0', ' ').replace('\u202f', ' ').trim();
    }
}
