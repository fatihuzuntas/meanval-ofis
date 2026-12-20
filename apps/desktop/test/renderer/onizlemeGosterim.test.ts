// Onay diyaloğu gösterimi: Türkçe alan etiketi, kuruşun para birimiyle biçimi, kart hata metni.
import { describe, expect, it } from 'vitest';
import type { OneriOnizleme } from '@ofis/contracts';
import { kartHataMetni, onizlemeSatirlari } from '../../src/renderer/sekmeler/onay/onizlemeGosterim.js';
import { paraMetni } from '../../src/renderer/ortak/bicim.js';

type Degisiklik = OneriOnizleme['degisiklik'];
function onizleme(alanlar: Degisiklik['alanlar'], eylem: Degisiklik['eylem'] = 'showcase_bakim_alacagi'): OneriOnizleme {
  return { onayId: null, hash: null, beklenenRevizyon: 2, degisiklik: { eylem, hizmetId: null, alanlar } };
}

describe('onay diyaloğu', () => {
  it('kuruşu ham sayı yerine para birimiyle gösterir', () => {
    const s = onizlemeSatirlari(onizleme([
      { alan: 'amount_minor', onceki: null, yeni: '1500050' },
      { alan: 'currency', onceki: null, yeni: 'USD' },
      { alan: 'service.amount_minor', onceki: '2000000', yeni: '1500050' },
    ]), 'TRY');
    expect(s[0]).toEqual({ etiket: 'Tutar', onceki: '—', yeni: paraMetni(1500050, 'USD') });
    expect(s[2]).toMatchObject({ etiket: 'Bakım satırı yıllık tutarı', onceki: paraMetni(2000000, 'USD') });
  });
  it('tarihe benzeyen belge numarası olduğu gibi, belge tarihi biçimli gösterilir', () => {
    const s = onizlemeSatirlari(onizleme([
      { alan: 'invoice_no', onceki: null, yeni: '2026-11-25' },
      { alan: 'invoice_date', onceki: null, yeni: '2026-11-25' },
    ]), 'TRY');
    expect(s[0]?.yeni).toBe('2026-11-25');
    expect(s[1]?.yeni).not.toBe('2026-11-25');
  });
  it('para alanı yoksa kartın birimini kullanır', () => {
    expect(onizlemeSatirlari(onizleme([{ alan: 'amount_minor', onceki: '100', yeni: '200' }]), 'EUR')[0]?.yeni).toBe(paraMetni(200, 'EUR'));
  });
});

describe('Eksikler kartları (host alan adları)', () => {
  it('ödeme silme: alacak ve sebep Türkçe etiketle', () => {
    const s = onizlemeSatirlari(onizleme([
      { alan: 'odeme_sil', onceki: 'Bakım 2026 — 1.000 ₺ · vade 2026-01-01 · bekliyor', yeni: null },
      { alan: 'sebep', onceki: null, yeni: 'Mükerrer kayıt' },
    ], 'showcase_odeme_silme'), 'TRY');
    expect(s.map((x) => x.etiket)).toEqual(['Silinecek alacak', 'Silme sebebi']);
    expect(s[0]?.yeni).toBe('—');
    expect(s[1]?.yeni).toBe('Mükerrer kayıt');
  });
  it('teklif düzeltme: durum Türkçe, geçerlilik biçimli, aktif notu vurgulu', () => {
    const s = onizlemeSatirlari(onizleme([
      { alan: 'teklif', onceki: null, yeni: 'Site yenileme' },
      { alan: 'teklif_toplam', onceki: 'tutarsız', yeni: '15.000,00 ₺' },
      { alan: 'teklif_gecerlilik', onceki: null, yeni: '2026-12-31' },
      { alan: 'teklif_durum', onceki: 'gonderildi', yeni: 'kabul' },
      { alan: 'musteri_aktif_notu', onceki: null, yeni: 'Kabul müşteriyi aktif yapar' },
    ], 'showcase_teklif_duzeltme'), 'TRY');
    expect(s.map((x) => x.etiket)).toEqual(['Teklif', 'Teklif toplamı', 'Geçerlilik', 'Teklif durumu', 'Not: müşteri durumu']);
    expect(s[1]).toMatchObject({ onceki: 'tutarsız', yeni: '15.000,00 ₺' });
    expect(s[2]?.yeni).not.toBe('2026-12-31');
    expect(s[3]).toMatchObject({ onceki: 'Gönderildi', yeni: 'Kabul' });
    expect(s[4]?.uyari).toBe(true);
    expect(s[0]?.uyari).toBeUndefined();
  });
  it('müşteri durumu kartı: durum Türkçe, pasif notu vurgulu', () => {
    const s = onizlemeSatirlari(onizleme([
      { alan: 'relationship', onceki: null, yeni: 'dogrudan' },
      { alan: 'status', onceki: 'aktif', yeni: 'pasif' },
      { alan: 'pasif_musteri_notu', onceki: null, yeni: 'Pasif müşteride 1 etkin hizmet kalır' },
    ], 'showcase_kayit_duzeltme'), 'TRY');
    expect(s[0]).toMatchObject({ etiket: 'İlişki', yeni: 'Doğrudan' });
    expect(s[1]).toMatchObject({ etiket: 'Durum', onceki: 'Aktif', yeni: 'Pasif' });
    expect(s[2]).toMatchObject({ etiket: 'Uyarı: pasif müşteride kalanlar', uyari: true });
  });
});

describe('kart hatası', () => {
  it('Showcase kodunu Türkçe yönlendirmeye çevirir, bilinmeyeni gösterir', () => {
    expect(kartHataMetni('currency_unsupported')).toMatch(/para birimi/);
    expect(kartHataMetni('period_not_on_anchor')).toMatch(/kök/);
    expect(kartHataMetni('yansima_eski')).toMatch(/eşitleyin/);
    expect(kartHataMetni('bilinmeyen_kod')).toBe('İşlem durumu: bilinmeyen_kod');
  });
});
