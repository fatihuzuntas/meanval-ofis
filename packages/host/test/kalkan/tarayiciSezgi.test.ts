import { describe, expect, it } from 'vitest';
import {
  adresKategorisi, baslikKategorisi, girdiKategorisi, govdeKategorisi, type TarayiciKategori,
} from '../../src/kalkan/tarayiciSezgi.js';

const ADRESLER: [string, TarayiciKategori[]][] = [
  ['https://shop.example.com/checkout/step-2', ['odeme']],
  ['https://example.com/cart/payment?token=x', ['odeme']],
  ['https://www.paypal.com/myaccount/summary', ['odeme']],
  ['https://checkout.stripe.com/c/pay/cs_live_1', ['odeme']],
  ['https://www.iyzico.com/', ['odeme']],
  ['https://internetsube.examplebank.com.tr/giris', ['odeme']],
  ['https://example.com.tr/siparis-onay', ['odeme']],
  ['https://example.com/hesap/para-gonder', ['odeme']],
  ['https://example.com/account/billing', ['odeme']],
  ['https://example.com/settings/password', ['guvenlik']],
  ['https://example.com/ayarlar/sifre-degistir', ['guvenlik']],
  ['https://example.com/security/two-factor', ['guvenlik']],
  ['https://example.com/settings/app-passwords', ['guvenlik']],
  ['https://example.com/account/delete', ['silme']],
  ['https://example.com/delete-account', ['silme']],
  ['https://example.com/hesap-sil', ['silme']],
  ['https://example.com/login', []],
  ['https://accounts.example.com/signin/v2/identifier', []],
  ['https://example.com/products/kirmizi-ayakkabi', []],
  ['https://example.com/urun/123?redirect=checkout', []],
  ['https://www.google.com/search?q=password', []],
  ['https://www.amazon.com.tr/gp/buy/spc/handlers/display.html', ['odeme']],
  ['https://shop.example.com/index.php?route=checkout/confirm', ['odeme']],
  ['https://app.example.com/#/checkout/payment', ['odeme']],
  ['https://dashboard.stripe.com/payouts', ['odeme']],
  ['https://www.binance.com/en/trade/BTC_USDT', ['odeme']],
  ['https://www.papara.com/personal/send', ['odeme']],
  ['https://console.hetzner.cloud/projects/1/servers/create', ['odeme']],
  ['https://sube.garantibbva.com.tr/isube/login', ['odeme']],
  ['https://github.com/settings/admin', ['guvenlik']],
  ['https://example.com/profile?tab=security', ['guvenlik']],
  ['https://example.com/hesap/kapat', ['silme']],
  ['https://example.com/account/remove', ['silme']],
  ['https://example.com/', []],
  ['chrome://newtab/', []],
  ['example.com/checkout', ['odeme']],
];

describe('tarayıcı sezgisi', () => {
  it.each(ADRESLER)('adres %s', (url, beklenen) => {
    expect(adresKategorisi(url)).toEqual(beklenen);
  });

  it('başlık sözlüğü kelime sınırıyla', () => {
    expect(baslikKategorisi('Ödeme · Mağaza')).toEqual(['odeme']);
    expect(baslikKategorisi('Checkout - Example')).toEqual(['odeme']);
    expect(baslikKategorisi('Şifre ayarları')).toEqual(['guvenlik']);
    expect(baslikKategorisi('Sign in - Example Accounts')).toEqual([]);
    expect(baslikKategorisi('Example Domain')).toEqual([]);
    expect(baslikKategorisi('Payday kampanyası')).toEqual([]);
  });

  it('gövdede yalnız kesin son-eylem ifadeleri', () => {
    expect(govdeKategorisi('Toplam 120 TL\nPay now')).toEqual(['odeme']);
    expect(govdeKategorisi('Siparişi Tamamla')).toEqual(['odeme']);
    expect(govdeKategorisi('ÖDEMEYİ ONAYLA')).toEqual(['odeme']);
    expect(govdeKategorisi('EFT gönder')).toEqual(['odeme']);
    expect(govdeKategorisi('Hesabımı sil')).toEqual(['silme']);
    expect(govdeKategorisi('Delete my account')).toEqual(['silme']);
    expect(govdeKategorisi('Change password')).toEqual(['guvenlik']);
    expect(govdeKategorisi('Parolayı değiştir')).toEqual(['guvenlik']);
    expect(govdeKategorisi('Kurtarma e-postasını değiştir')).toEqual(['guvenlik']);
    for (const [metin, kat] of [
      ['Buy now', 'odeme'], ['Satın al', 'odeme'], ['Ödeme yap', 'odeme'], ['Şimdi öde', 'odeme'], ['Siparişi ver', 'odeme'],
      ['Jetzt bezahlen', 'odeme'], ['Delete your account', 'silme'], ['Hesabı sil', 'silme'],
      ['Hesabımı kalıcı olarak sil', 'silme'], ['Eliminar cuenta', 'silme'], ['Şifre değiştir', 'guvenlik'],
      ['Update password', 'guvenlik'], ['Disable two-factor authentication', 'guvenlik'], ['Desactivar 2FA', 'guvenlik'],
    ] as const) {
      expect(govdeKategorisi(metin)).toEqual([kat]);
    }
    for (const negatif of ['Sepete ekle', 'Add to cart', 'Şifremi unuttum', 'Giriş yap', 'Pay', 'Onayla', 'Başvur']) {
      expect(govdeKategorisi(negatif)).toEqual([]);
    }
  });

  it('girdide kart numarası (Luhn) ve IBAN ödeme sayılır', () => {
    expect(girdiKategorisi(['4111 1111 1111 1111'])).toEqual(['odeme']);
    expect(girdiKategorisi(['5500-0000-0000-0004'])).toEqual(['odeme']);
    expect(girdiKategorisi(['4111 1111 1111 1112'])).toEqual([]);
    expect(girdiKategorisi(['TR33 0006 1005 1978 6457 8413 26'])).toEqual(['odeme']);
    expect(girdiKategorisi(['GB82WEST12345698765432'])).toEqual(['odeme']);
    expect(girdiKategorisi(['TR33 0006 1005 1978 6457 8413 27'])).toEqual([]);
    expect(girdiKategorisi(['Merhaba, başvurumu iletiyorum.', '0532 123 45 67'])).toEqual([]);
    expect(girdiKategorisi(['place order'])).toEqual(['odeme']);
    expect(girdiKategorisi(['hesabımı kapat'])).toEqual(['silme']);
  });
});
