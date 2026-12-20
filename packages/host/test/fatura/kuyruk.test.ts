import { describe, expect, it } from 'vitest';
import { faturaKuyrugu, faturaOzeti, type FaturaKuyrukGirdisi } from '../../src/fatura/kuyruk.js';
import { listeSatiri } from '../../src/musteri/gorunum.js';
import { C1, faturaKur, HB, M1, O, yeniOdeme } from './ortak.js';

function girdi(): FaturaKuyrukGirdisi {
  const k = faturaKur();
  try {
    return k.fatura.girdi();
  } finally {
    k.db.kapat();
  }
}

const sinif = (g: FaturaKuyrukGirdisi, id: string) => faturaKuyrugu(g).find((s) => s.odemeId === id);

describe('fatura kuyruğu', () => {
  it.each([
    [O.bakimOdendi, 'tamam', null],
    [O.bakimAcik, 'kesildi_odenmedi', null],
    [O.bagis, 'fatura_gerekmez', null],
    [O.hosting, 'dogrulanacak', 'sahiplik'],
    [O.pesinat, 'odendi_kesilmedi', null],
    [O.tasarim, 'odendi_kesilmedi', null],
    [O.ara, 'bekliyor', null],
  ] as const)('%s → %s', (id, beklenen, neden) => {
    expect(sinif(girdi(), id)).toMatchObject({ sinif: beklenen, neden });
  });

  it('taslaklı ödenmiş alacak "kesilmedi" sayılır, belge özeti taşır; kesildi/ödenmedi çifti', () => {
    const g = girdi();
    expect(sinif(g, O.tasarim)).toMatchObject({ sinif: 'odendi_kesilmedi', fatura: { id: C1, durum: 'taslak', belgeNo: null } });
    expect(sinif(g, O.bakimAcik)).toMatchObject({ fatura: { durum: 'kesildi', belgeNo: 'GIB2026000000001', belgeTarihi: '2026-11-20' } });
    expect(sinif(g, O.bagis)?.muafGerekce).toBe('Bağış; fatura kesilmez');
  });

  it.each([
    ['iliski', (g: FaturaKuyrukGirdisi) => { g.musteriler = g.musteriler.map((m) => ({ ...m, iliski: null })); }],
    ['ortak', (g: FaturaKuyrukGirdisi) => { g.musteriler = g.musteriler.map((m) => ({ ...m, iliski: 'ortak_uzerinden' })); }],
    ['ic_marka', (g: FaturaKuyrukGirdisi) => { g.musteriler = g.musteriler.map((m) => ({ ...m, iliski: 'ic_marka' })); }],
    ['tutar_eksik', (g: FaturaKuyrukGirdisi) => { g.odemeler = g.odemeler.map((o) => (o.id === O.pesinat ? { ...o, tutar_kurus: null } : o)); }],
    ['sahiplik', (g: FaturaKuyrukGirdisi) => {
      g.odemeler = g.odemeler.map((o) => (o.id === O.pesinat ? { ...o, hizmet_id: HB } : o));
    }],
  ] as const)('doğrulama nedeni: %s', (neden, degistir) => {
    const g = girdi();
    degistir(g);
    expect(sinif(g, O.pesinat)).toMatchObject({ sinif: 'dogrulanacak', neden });
    // Belgesi kesilmiş ya da muaf alacak doğrulanacak sayılmaz.
    expect(sinif(g, O.bakimOdendi)?.sinif).toBe('tamam');
    expect(sinif(g, O.bagis)?.sinif).toBe('fatura_gerekmez');
  });

  it('bakım hizmetinin belirsiz sahipliği de doğrulama ister; kaynakta silinen alacak girmez', () => {
    const g = girdi();
    const bakimH = g.hizmetler.find((h) => h.tur === 'bakim');
    if (bakimH === undefined) throw new Error('Fixture bakımı eksik');
    g.hizmetler = g.hizmetler.map((h) => (h.id === bakimH.id ? { ...h, odeyen: 'bilinmiyor', yansitma: 'ayri' } : h));
    const yeni = 'e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1';
    const bakimYeni = 'e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2';
    g.odemeler = [...g.odemeler.map((o) => (o.id === O.pesinat ? { ...o, silindi_at: 5 } : o)), yeniOdeme(g, yeni),
      yeniOdeme(g, bakimYeni, { hizmet_id: bakimH.id })];
    expect(sinif(g, O.bakimAcik)?.sinif).toBe('kesildi_odenmedi');
    expect(sinif(g, bakimYeni)).toMatchObject({ sinif: 'dogrulanacak', neden: 'sahiplik' });
    expect(sinif(g, O.pesinat)).toBeUndefined();
    expect(sinif(g, yeni)?.sinif).toBe('bekliyor');
  });

  it('müşterinin ödediği ya da yansıtılmayan kalem kuyruğa ve kesilmemiş sayacına girmez', () => {
    const g = girdi();
    const ad = 'e3e3e3e3-e3e3-4e3e-8e3e-e3e3e3e3e3e3';
    const yok = 'e4e4e4e4-e4e4-4e4e-8e4e-e4e4e4e4e4e4';
    const alanAdi = g.hizmetler.find((h) => h.odeyen === 'musteri');
    const bakimH = g.hizmetler.find((h) => h.tur === 'bakim');
    if (alanAdi === undefined || bakimH === undefined) throw new Error('Fixture hizmeti eksik');
    g.hizmetler = g.hizmetler.map((h) => (h.id === bakimH.id ? { ...h, odeyen: 'biz', yansitma: 'yok' } : h));
    const ekler = [yeniOdeme(g, ad, { hizmet_id: alanAdi.id, durum: 'odendi', odeme_tarihi: '2026-11-20' }),
      yeniOdeme(g, yok, { hizmet_id: bakimH.id, vade: '2026-01-01' })];
    const m = g.musteriler.find((x) => x.id === M1);
    if (m === undefined) throw new Error('Fixture müşterisi eksik');
    const once = listeSatiri(m, g.hizmetler, g.odemeler, g.bugun, new Map(g.faturalar.map((f) => [f.id, f])));
    g.odemeler = [...g.odemeler, ...ekler];
    expect(sinif(g, ad)).toBeUndefined();
    expect(sinif(g, yok)).toBeUndefined();
    // Bağlı faturası olan kalem kapsam dışı olsa da görünür kalır.
    expect(sinif(g, O.bakimAcik)?.sinif).toBe('kesildi_odenmedi');
    const sonra = listeSatiri(m, g.hizmetler, g.odemeler, g.bugun, new Map(g.faturalar.map((f) => [f.id, f])));
    expect(sonra.kesilmemisFaturaAdedi).toBe(once.kesilmemisFaturaAdedi);
  });

  it('iptal fatura belge sayılmaz; özet sınıf başına adet ve para toplamı verir', () => {
    const g = girdi();
    g.faturalar = g.faturalar.map((f) => (f.id === C1 ? { ...f, durum: 'iptal' } : f));
    expect(sinif(g, O.ara)?.fatura).toBeNull();
    const ozet = faturaOzeti(faturaKuyrugu(girdi()));
    expect(ozet.map((s) => s.sinif)).toEqual(['tamam', 'kesildi_odenmedi', 'fatura_gerekmez', 'dogrulanacak', 'odendi_kesilmedi', 'bekliyor']);
    expect(ozet.find((s) => s.sinif === 'odendi_kesilmedi')).toMatchObject({ adet: 2, toplam: { TRY: { toplamKurus: 4000000, adet: 2 } } });
    expect(faturaKuyrugu(girdi()).every((s) => s.musteriId === M1)).toBe(true);
  });
});
