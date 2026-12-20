import { expect, it } from 'vitest';
import { bakimPlani } from '../../src/bakim/plan.js';
import { H2 } from '../oneri/ortak.js';
import { bekciKur, ODEME } from './ortak.js';

it('T-45 fiyatı T-30’da aynı dönem için tek taslağa taşınır', () => {
  const k = bekciKur();
  try {
    const g = k.girdi();
    const fiyat = bakimPlani(g);
    expect(fiyat).toMatchObject([{ dedupeKey: `fiyat:${H2}:2028-01-05`, veri: { tutarKurus: 1500050, fiyatKaynagi: 'satir' } }]);
    const taslak = bakimPlani({ ...g, bugun: '2026-12-06',
      fiyatKararlari: [{ hizmet_id: H2, donem_bitis: '2028-01-05', fiyat_kurus: 45000, fiyat_kaynagi: 'elle', para_birimi: 'TRY' }] });
    expect(taslak).toMatchObject([{ dedupeKey: `yenileme:${H2}:2028-01-05`, veri: { tutarKurus: 45000, fiyatKaynagi: 'elle', gecikmis: false } }]);
    expect(bakimPlani({ ...g, bugun: '2027-01-20' })).toMatchObject([
      { dedupeKey: `yenileme:${H2}:2028-01-05`, veri: { gecikmis: true, adim: 'gecikme_7' } },
    ]);
  } finally {
    k.db.kapat();
  }
});

it('fiyat uydurmaz; önceki dönem bölünmüşse tutarı kuruş olarak toplar', () => {
  const k = bekciKur();
  try {
    const g = k.girdi();
    const hizmetler = g.hizmetler.map((h) => ({ ...h, tutar_kurus: null }));
    expect(bakimPlani({ ...g, hizmetler })).toContainEqual(expect.objectContaining({
      kanitOzeti: 'Fiyat belirlenecek.', veri: expect.objectContaining({ tur: 'fiyat', fiyatKaynagi: 'yok', tutarKurus: null }),
    }));
    const temel = {
      id: ODEME, musteri_id: g.musteri.id, hizmet_id: H2, tur: 'bakim' as const, durum: 'odendi', silindi_at: null,
      donem_baslangic: '2026-01-05', donem_bitis: '2027-01-05', bolunen_id: null, tahsilat_ref: null,
      olusturma_at: null, odeme_tarihi: '2026-01-10', vade: '2026-01-05', para_birimi: 'TRY',
      nesil: 1, cekildi_at: 1, revizyon: 1, aciklama: 'Ornek', fatura_id: null, fatura_muaf_gerekce: null, fatura_muaf_at: null,
      teklif_id: null,
    };
    const odemeler = [{ ...temel, tutar_kurus: 500050 }, { ...temel, id: 'b', bolunen_id: temel.id, tutar_kurus: 1000000 }];
    expect(bakimPlani({ ...g, hizmetler, odemeler })).toContainEqual(expect.objectContaining({
      veri: expect.objectContaining({ tur: 'fiyat', fiyatKaynagi: 'onceki_yil', tutarKurus: 1500050 }),
    }));
  } finally {
    k.db.kapat();
  }
});

it('faturaya bağlı açık bakım alacağında bölme eylemi sunulmaz, tam ödeme kalır', () => {
  const k = bekciKur();
  try {
    const g = k.girdi();
    const temel = {
      id: ODEME, musteri_id: g.musteri.id, hizmet_id: H2, tur: 'bakim' as const, durum: 'bekliyor', silindi_at: null,
      donem_baslangic: '2027-01-05', donem_bitis: '2028-01-05', bolunen_id: null, tahsilat_ref: null,
      olusturma_at: null, odeme_tarihi: null, vade: '2027-01-05', para_birimi: 'TRY', tutar_kurus: 1500050,
      nesil: 1, cekildi_at: 1, revizyon: 1, aciklama: 'Ornek', fatura_id: null, fatura_muaf_gerekce: null, fatura_muaf_at: null,
      teklif_id: null,
    };
    const tahsilat = (fatura_id: string | null) => bakimPlani({ ...g, odemeler: [{ ...temel, fatura_id }] })
      .find((t) => t.veri.tur === 'tahsilat')?.veri;
    expect(tahsilat(null)).toMatchObject({ eylemler: ['showcase_odendi', 'showcase_bol'] });
    expect(tahsilat('00000000-0000-4000-8000-000000000065')).toMatchObject({ eylemler: ['showcase_odendi'] });
  } finally {
    k.db.kapat();
  }
});
