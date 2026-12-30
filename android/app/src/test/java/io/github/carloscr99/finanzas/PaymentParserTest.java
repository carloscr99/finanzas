package io.github.carloscr99.finanzas;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class PaymentParserTest {
    private static void expect(String title, String text, long cents, String merchant) {
        PaymentParser.Payment p = PaymentParser.parse(title, text);
        assertNotNull(title + " | " + text, p);
        assertEquals(cents, p.amountCents);
        assertEquals(merchant, p.merchant);
    }

    @Test
    public void googleWallet() {
        expect("MERCADONA VALENCIA", "12,30 € con Visa ••1234", 1230, "MERCADONA VALENCIA");
        expect("Repsol", "1.045,00\u00a0€ con Mastercard ••0460", 104500, "Repsol");
        expect("Coffee Shop", "€4.50 with Visa ••1234", 450, "Coffee Shop");
    }

    @Test
    public void bankNotices() {
        expect("Compra de 23,45 €", "en LIDL ALBORAYA con tu tarjeta *1234", 2345, "LIDL ALBORAYA");
        expect("Santander", "Pago de 8,5 EUR en BAR PEPE.", 850, "BAR PEPE");
        expect("Aviso", "Compra por 60 euros en Gasolinera BP el 30/12/2026", 6000, "Gasolinera BP");
    }

    @Test
    public void bizumSent() {
        expect("Bizum", "Has enviado 10,00 € a Juan P.", 1000, "Juan P");
        expect("Bizum enviado", "15 € para Marta", 1500, "Marta");
    }

    @Test
    public void ignoresMoneyInAndFailures() {
        assertNull(PaymentParser.parse("Bizum", "Has recibido 10,00 € de Juan"));
        assertNull(PaymentParser.parse("MERCADONA", "Pago rechazado de 12,30 €"));
        assertNull(PaymentParser.parse("Devolución", "5,00 € de AMAZON"));
        assertNull(PaymentParser.parse("Hola", "Tienes un mensaje nuevo"));
        assertNull(PaymentParser.parse(null, null));
    }

    @Test
    public void amounts() {
        assertEquals(123456, PaymentParser.toCents("1.234,56"));
        assertEquals(123456, PaymentParser.toCents("1,234.56"));
        assertEquals(123400, PaymentParser.toCents("1.234"));
        assertEquals(1230, PaymentParser.toCents("12.30"));
        assertEquals(1230, PaymentParser.toCents("12,3"));
        assertEquals(500, PaymentParser.toCents("5"));
    }
}
