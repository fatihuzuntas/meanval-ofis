// Yıllık bakım tarifesi (Kullanıcının 25 Kas cevabı): önceki yıl yoksa backend'e göre tarife; backend bilinmiyorsa soru;
// tarife satırdan farklı para birimindeyse satıra o rakam yazılmaz, para birimi düzeltmesi sunulur. Tutarlar testtir.
import type { Katalog } from '@ofis/contracts';
import { expect, it } from 'vitest';
import { hizmetAdimlari } from '../../src/bakim/gorunum.js';
import { bakimOnizle } from '../../src/bakim/onizleme.js';
import { bakimPlani } from '../../src/bakim/plan.js';
import { H2, M1 } from '../oneri/ortak.js';
import { bekciKur, HEDEF, ODEME } from './ortak.js';

const USD: Katalog['bakimTarifesi'] = { paraBirimi: 'USD', backendsizKurus: 10_000, backendliKurus: 20_000 };
const TRY: Katalog['bakimTarifesi'] = { paraBirimi: 'TRY', backendsizKurus: 400_000, backendliKurus: 800_000 };
const fiyatVerisi = (kartlar: ReturnType<typeof bakimPlani>) => kartlar.find((k) => k.veri.tur === 'fiyat')?.veri;

it('tarife yoksa önceki davranış: satır tutarı, kartta tarife bilgisi yok', () => {
  const k = bekciKur();
  try {
    const v = fiyatVerisi(bakimPlani(k.girdi()));
    expect(v).toMatchObject({ tutarKurus: 1500050, fiyatKaynagi: 'satir', eylemler: ['fiyat_onayi'] });
    expect(v !== undefined && 'tarife' in v).toBe(false);
  } finally {
    k.db.kapat();
  }
});

it('backend biliniyorsa tarife; bilinmiyorsa satır (yoksa boş) ve tarife bilgisi; önceki yıl tarifeden önce', () => {
  const k = bekciKur();
  try {
    k.durum.tarife = TRY;
    const g = k.girdi();
    expect(g.backend).toBe('bilinmiyor');
    expect(fiyatVerisi(bakimPlani({ ...g, backend: 'yok', backendKaynagi: 'elle' })))
      .toMatchObject({ tutarKurus: 400_000, fiyatKaynagi: 'tarife', tarife: { backend: 'yok', uyumlu: true } });
    expect(fiyatVerisi(bakimPlani({ ...g, backend: 'var', backendKaynagi: 'bag' })))
      .toMatchObject({ tutarKurus: 800_000, fiyatKaynagi: 'tarife', tarife: { backendKaynagi: 'bag' } });
    const hizmetler = g.hizmetler.map((h) => ({ ...h, tutar_kurus: null }));
    expect(fiyatVerisi(bakimPlani({ ...g, hizmetler })))
      .toMatchObject({ tutarKurus: null, fiyatKaynagi: 'yok', tarife: { backend: 'bilinmiyor', backendsizKurus: 400_000 } });
    const onceki = {
      id: ODEME, musteri_id: M1, hizmet_id: H2, tur: 'bakim' as const, durum: 'odendi', silindi_at: null,
      donem_baslangic: '2026-01-05', donem_bitis: '2027-01-05', bolunen_id: null, tahsilat_ref: null, olusturma_at: null,
      odeme_tarihi: '2026-01-10', vade: '2026-01-05', para_birimi: 'TRY', tutar_kurus: 450_000, nesil: 1, cekildi_at: 1, revizyon: 1,
      aciklama: 'Ornek', fatura_id: null, fatura_muaf_gerekce: null, fatura_muaf_at: null, teklif_id: null,
    };
    expect(fiyatVerisi(bakimPlani({ ...g, backend: 'var', odemeler: [onceki] })))
      .toMatchObject({ tutarKurus: 450_000, fiyatKaynagi: 'onceki_yil' });
  } finally {
    k.db.kapat();
  }
});

it('TRY satıra USD tarife rakamı önerilmez; kart para birimi düzeltmesini sunar ve önizleme currency yazar', () => {
  const k = bekciKur();
  try {
    k.durum.tarife = USD;
    k.bakim.yerel.backendYaz(M1, 'yok', 1);
    const v = fiyatVerisi(bakimPlani(k.girdi()));
    expect(v).toMatchObject({
      tutarKurus: 1500050, paraBirimi: 'TRY', fiyatKaynagi: 'satir', eylemler: ['fiyat_onayi', 'showcase_bakim_duzelt'],
      tarife: { paraBirimi: 'USD', backend: 'yok', backendKaynagi: 'elle', uyumlu: false },
    });
    k.bakim.tara();
    const s = k.db.get<{ id: number }>("SELECT id FROM musteri_oneri WHERE dedupe_key = ?", `fiyat:${H2}:2028-01-05`);
    const satir = s === undefined ? null : k.oneri.servis.satir(s.id);
    if (satir === null) throw new Error('fiyat kartı yok');
    // Yalnız birim değişimi eski sayıyı yeni birimde bırakırdı (15.000,50 TL → 15.000,50 USD): yeni tutar zorunlu.
    expect(() => bakimOnizle(k.bakim, satir, { eylem: 'showcase_bakim_duzelt', paraBirimi: 'USD' }, () => ({ hedef: HEDEF, ozet: 'o' })))
      .toThrow(expect.objectContaining({ kod: 'girdi_gecersiz' }));
    const { istek, degisiklik } = bakimOnizle(k.bakim, satir, { eylem: 'showcase_bakim_duzelt', paraBirimi: 'USD', tutar: 10_000 },
      () => ({ hedef: HEDEF, ozet: 'o' }));
    expect(istek).toMatchObject({ tur: 'bakim_duzelt', hizmetId: H2, govde: { set: { currency: 'USD', amount_minor: 10_000 } } });
    expect(degisiklik.alanlar).toContainEqual({ alan: 'currency', onceki: 'TRY', yeni: 'USD' });
    expect(degisiklik.alanlar).toContainEqual({ alan: 'amount_minor', onceki: '1500050', yeni: '10000' });
    // Fiyat onayı kaynak `tarife` ile yazılabilir (göç 024 CHECK).
    k.durum.tarife = TRY;
    k.bakim.tara(k.durum.simdi, true);
    const fiyat = bakimOnizle(k.bakim, satir, { eylem: 'fiyat_onayi', tutar: 400_000 }, () => ({ hedef: HEDEF, ozet: 'o' })).istek;
    expect(fiyat).toMatchObject({ tur: 'fiyat', govde: { kaynak: 'tarife', tutar: 400_000 } });
    if (fiyat.tur !== 'fiyat') throw new Error('fiyat isteği bekleniyordu');
    k.bakim.depo.fiyatYaz(satir.id, fiyat, 5);
    expect(k.bakim.depo.fiyatKararlari()).toMatchObject([{ fiyat_kaynagi: 'tarife', fiyat_kurus: 400_000 }]);
  } finally {
    k.db.kapat();
  }
});

it('tarama aynı gün ve nesilde iş yapmaz; `zorla` backend değişikliğini karta yansıtır; panel bağı `var` sayılır', () => {
  const k = bekciKur();
  try {
    k.durum.tarife = TRY;
    k.bakim.tara();
    const veri = () => JSON.parse(k.db.get<{ v: string }>("SELECT veri_json AS v FROM musteri_oneri WHERE dedupe_key = ?",
      `fiyat:${H2}:2028-01-05`)?.v ?? 'null') as { tutarKurus: number | null; fiyatKaynagi: string };
    expect(veri()).toMatchObject({ tutarKurus: 1500050, fiyatKaynagi: 'satir' });
    k.db.run(`INSERT INTO musteri_bagi(musteri_id, tur, deger, durum, kaynak, kanit_json, olusturma_at, karar_at)
      VALUES (?, 'panel', 'https://panel.ornek', 'onayli', 'elle', '{}', 1, 1)`, M1);
    expect(k.bakim.yerel.backendBul(M1)).toEqual({ backend: 'var', kaynak: 'bag' });
    k.bakim.tara();
    expect(veri()).toMatchObject({ fiyatKaynagi: 'satir' });
    k.bakim.tara(k.durum.simdi, true);
    expect(veri()).toMatchObject({ tutarKurus: 800_000, fiyatKaynagi: 'tarife' });
    k.bakim.yerel.backendYaz(M1, 'yok', 2);
    expect(k.bakim.yerel.backendBul(M1)).toEqual({ backend: 'yok', kaynak: 'elle' });
  } finally {
    k.db.kapat();
  }
});

it('ödeyecek etiketli hizmet müşteri öder adımı alır (Kullanıcıya yine hatırlatılır)', () => {
  const k = bekciKur();
  try {
    const g = k.girdi();
    const diger = g.hizmetler.find((h) => h.tur !== 'bakim' && h.aktif === 1 && h.silindi_at === null);
    if (diger === undefined) throw new Error('bakım dışı hizmet yok');
    k.bakim.yerel.odeyecekYaz(diger.id, 'Ucuncu Kisi', 1);
    expect(hizmetAdimlari(k.girdi())).toContainEqual(expect.objectContaining({ hizmetId: diger.id, kalemTuru: 'musteri_oder' }));
  } finally {
    k.db.kapat();
  }
});
