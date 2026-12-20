import type { IntakeTaslagi } from '@ofis/contracts';
import { IntakeTaslagiSemasi } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { dogrula, kabulTamamMi, tutarYaz } from '../../src/intake/dogrulama.js';
import { bosTaslak, formSorulari } from '../../src/intake/taslak.js';
import { SIMDI } from './yardimci.js';

function dolu<K extends keyof IntakeTaslagi>(t: IntakeTaslagi, ad: K, deger: NonNullable<IntakeTaslagi[K]['deger']>): IntakeTaslagi {
  return { ...t, [ad]: { deger, kaynak: 'kullanici', durum: 'dolu' } };
}
const taksit = (key: string, tutarKurus: number, paraBirimi = 'TRY') => ({ key, tutarKurus, paraBirimi, vade: null, aciklama: null });
const kodlar = (t: IntakeTaslagi) => dogrula(t, SIMDI).map((s) => s.kod);

describe('taslak şeması', () => {
  it('boş taslak şemadan geçer; durum/değer tutarsızlığı reddedilir', () => {
    expect(IntakeTaslagiSemasi.safeParse(bosTaslak()).success).toBe(true);
    const kotu = { ...bosTaslak(), email: { deger: 'a@b.co', kaynak: 'kullanici', durum: 'bilinmiyor' } };
    expect(IntakeTaslagiSemasi.safeParse(kotu).success).toBe(false);
    const dolusuz = { ...bosTaslak(), email: { deger: null, kaynak: 'kullanici', durum: 'dolu' } };
    expect(IntakeTaslagiSemasi.safeParse(dolusuz).success).toBe(false);
  });

  it('para kuruş tamsayı, tarih YYYY-MM-DD', () => {
    const t = dolu(bosTaslak(), 'fiyat', { tutarKurus: 1500000, paraBirimi: 'TRY' });
    expect(IntakeTaslagiSemasi.safeParse(t).success).toBe(true);
    expect(IntakeTaslagiSemasi.safeParse(dolu(bosTaslak(), 'fiyat', { tutarKurus: 1500.5, paraBirimi: 'TRY' })).success).toBe(false);
    expect(IntakeTaslagiSemasi.safeParse(dolu(bosTaslak(), 'baslangic', '2026-02-30')).success).toBe(false);
    expect(IntakeTaslagiSemasi.safeParse(dolu(bosTaslak(), 'baslangic', '30.11.2026')).success).toBe(false);
  });
});

describe('dogrula', () => {
  it('negatif tutar yakalanır (fiyat, taksit, hizmet)', () => {
    let t = dolu(bosTaslak(), 'fiyat', { tutarKurus: -100, paraBirimi: 'TRY' });
    t = dolu(t, 'odemePlani', [taksit('ilk', -50)]);
    t = dolu(t, 'yenilenenHizmetler', [{ key: 'd', type: 'domain', label: 'Domain', provider: null, periodStart: null, periodEnd: null, tutarKurus: -1, paraBirimi: 'TRY' }]);
    expect(kodlar(t).filter((k) => k === 'negatif_tutar')).toHaveLength(3);
  });

  it('taksit toplamı fiyatla aynı para biriminde eşleşmezse fark sorusu üretir', () => {
    let t = dolu(bosTaslak(), 'fiyat', { tutarKurus: 1500000, paraBirimi: 'TRY' });
    t = dolu(t, 'odemePlani', [taksit('1', 500000), taksit('2', 500000)]);
    const s = dogrula(t, SIMDI).find((x) => x.kod === 'taksit_fark');
    expect(s?.siddet).toBe('soru');
    expect(s?.soru).toContain('5.000,00 TRY fark');
    expect(kabulTamamMi(t, dogrula(t, SIMDI))).toBe(false);
    t = dolu(t, 'odemePlani', [taksit('1', 500000), taksit('2', 1000000)]);
    expect(kodlar(t)).not.toContain('taksit_fark');
  });

  it('çoklu para birimi sessiz çevrilmez: soru + fark', () => {
    let t = dolu(bosTaslak(), 'fiyat', { tutarKurus: 1000000, paraBirimi: 'TRY' });
    t = dolu(t, 'odemePlani', [taksit('1', 500000), taksit('2', 500000, 'USD')]);
    const k = kodlar(t);
    expect(k).toContain('coklu_para_birimi');
    expect(k).toContain('taksit_fark'); // yalnız TRY taksiti toplanır, USD çevrilmez
  });

  it('bitiş başlangıçtan önce olamaz; eşit olabilir', () => {
    let t = dolu(dolu(bosTaslak(), 'baslangic', '2026-12-10'), 'bitis', '2026-12-01');
    expect(kodlar(t)).toContain('tarih_sirasi');
    t = dolu(t, 'bitis', '2026-12-10');
    expect(kodlar(t)).not.toContain('tarih_sirasi');
  });

  it('fiyat yokken taksit planı kesinleşmez; hizmet tutarı varsa dahil mi sorulur', () => {
    let t = dolu(bosTaslak(), 'odemePlani', [taksit('1', 100)]);
    expect(kodlar(t)).toContain('plan_kesin_degil');
    t = dolu(t, 'yenilenenHizmetler', [{ key: 'h', type: 'hosting', label: 'Hosting', provider: null, periodStart: null, periodEnd: null, tutarKurus: 50000, paraBirimi: 'TRY' }]);
    expect(kodlar(t)).toContain('hizmet_dahil_mi');
    expect(formSorulari(t).map((s) => s.alan)).not.toContain('odemePlani');
  });

  it('iletişim veya fiyat yoksa kabul tamamlanmaz', () => {
    let t = dolu(bosTaslak(), 'fiyat', { tutarKurus: 100, paraBirimi: 'TRY' });
    expect(kabulTamamMi(t, dogrula(t, SIMDI))).toBe(false);
    t = dolu(t, 'email', 'a@b.co');
    expect(kabulTamamMi(t, dogrula(t, SIMDI))).toBe(true);
  });

  it('tutarYaz', () => {
    expect(tutarYaz(1500050, 'TRY')).toBe('15.000,50 TRY');
    expect(tutarYaz(5, 'USD')).toBe('0,05 USD');
  });
});
