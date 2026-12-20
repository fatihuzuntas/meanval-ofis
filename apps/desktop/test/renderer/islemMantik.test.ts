// Eksikler işlem kartları: ödeme silme sebebi, teklif düzeltme seti ve kart gövdesi metinleri.
import { describe, expect, it } from 'vitest';
import type { EksikTeklif } from '@ofis/contracts';
import { BOS_TEKLIF_TASLAGI, odemeSilmeParametreleri, teklifKartParametreleri, teklifSetMetinleri } from '../../src/renderer/sekmeler/musteriler/eksikler/islemMantik.js';
import { TUR_ETIKETLERI } from '../../src/renderer/sekmeler/onay/onayMantik.js';

const P1 = '66666666-6666-4666-8666-666666666666';
const T1 = '44444444-4444-4444-8444-444444444444';
const teklif = (ek: Partial<EksikTeklif> = {}): EksikTeklif =>
  ({ teklifId: T1, baslik: 'Web', durum: 'gonderildi', toplam: { kurus: 100000, paraBirimi: 'TRY' }, paraBirimi: 'TRY', gecerlilik: '2026-12-01', eksikler: ['teklif_gecerlilik'], yazilabilir: true, ...ek });

describe('odemeSilmeParametreleri', () => {
  it('sebep kırpılır; boş sessiz, kısa ve uzun hatalı', () => {
    expect(odemeSilmeParametreleri(P1, '  Hizmet kapandı ')).toEqual({ ok: true, params: { tur: 'odeme_silme', odemeId: P1, sebep: 'Hizmet kapandı' } });
    expect(odemeSilmeParametreleri(P1, '  ')).toMatchObject({ ok: false, bos: true });
    expect(odemeSilmeParametreleri(P1, 'ab')).toMatchObject({ ok: false, bos: false, hata: 'Sebep en az 3 karakter olmalı.' });
    expect(odemeSilmeParametreleri(P1, 'a'.repeat(501))).toMatchObject({ ok: false, hata: 'Sebep en çok 500 karakter olabilir.' });
  });
});

describe('teklifKartParametreleri', () => {
  it('değişiklik yoksa sessiz boş; yansımayla aynı değerler gönderilmez', () => {
    expect(teklifKartParametreleri(teklif(), BOS_TEKLIF_TASLAGI)).toMatchObject({ ok: false, bos: true });
    expect(teklifKartParametreleri(teklif(), { ...BOS_TEKLIF_TASLAGI, durum: 'gonderildi', gecerlilik: '2026-12-01', toplam: '1.000' })).toMatchObject({ ok: false, bos: true });
  });

  it('toplam, geçerlilik, durum ve geçerliliği kaldırma', () => {
    const s = teklifKartParametreleri(teklif(), { ...BOS_TEKLIF_TASLAGI, toplam: '2000', durum: 'kabul', gecerlilikKaldir: true });
    expect(s.ok && s.params).toEqual({ tur: 'teklif_duzeltme', teklifId: T1, set: { toplamKurus: 200000, gecerlilik: null, durum: 'kabul' } });
  });

  it('para birimi değişince mevcut toplam varken yeni toplam zorunlu; toplamsız teklifte tek başına olur', () => {
    expect(teklifKartParametreleri(teklif(), { ...BOS_TEKLIF_TASLAGI, paraBirimi: 'USD' })).toMatchObject({ ok: false, bos: false, hata: 'Para birimi değişince yeni toplamı da gir.' });
    const s = teklifKartParametreleri(teklif(), { ...BOS_TEKLIF_TASLAGI, paraBirimi: 'USD', toplam: '100' });
    expect(s.ok && s.params).toMatchObject({ set: { toplamKurus: 10000, paraBirimi: 'USD' } });
    const bos = teklifKartParametreleri(teklif({ toplam: null }), { ...BOS_TEKLIF_TASLAGI, paraBirimi: 'EUR' });
    expect(bos.ok && bos.params).toMatchObject({ set: { paraBirimi: 'EUR' } });
  });

  it('geçersiz toplam hata verir', () => {
    expect(teklifKartParametreleri(teklif(), { ...BOS_TEKLIF_TASLAGI, toplam: 'abc' })).toMatchObject({ ok: false, bos: false });
  });
});

describe('kart metinleri', () => {
  it('set metinleri okunur; tür etiketleri tanımlı', () => {
    expect(teklifSetMetinleri({ toplamKurus: 150050, paraBirimi: 'TRY', gecerlilik: null, durum: 'kabul' })).toEqual([expect.stringContaining('Toplam: '), 'Geçerlilik: kaldırılacak', 'Durum: Kabul']);
    expect(TUR_ETIKETLERI.odeme_silme).toBe('Ödeme silme');
    expect(TUR_ETIKETLERI.teklif_duzeltme).toBe('Teklif düzeltme');
  });
});

describe('yeni kart türleri', () => {
  it('proje_taksidi ve odeme_odendi etiketleri', () => {
    expect(TUR_ETIKETLERI.proje_taksidi).toBe('Proje taksit planı');
    expect(TUR_ETIKETLERI.odeme_odendi).toBe('Ödendi işareti');
  });

  it('crm_hiz_siniri hata metni', async () => {
    const { HATA_ETIKETLERI } = await import('../../src/renderer/sekmeler/intakeYardimci.js');
    expect(HATA_ETIKETLERI.crm_hiz_siniri).toBe('Showcase şu an çok sık yazım aldı; bir dakika sonra yeniden deneyin.');
  });
});
