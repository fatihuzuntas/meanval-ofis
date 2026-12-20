// Fatura varsayılanı `gerekmez` (göç 024): işaretsiz alacak kart açmaz; elle ya da faturalı işten "gerekli" işareti
// kuyruğa düşürür; geçmiş ödenmişler tek toplu kartta, sıralı tek tek yazılır.
import type { FaturaTopluMuafVerisi } from '@ofis/contracts';
import { describe, expect, it, vi } from 'vitest';
import { faturaGerekliMiKur } from '../../src/fatura/isaret.js';
import { faturaAlacaklari } from '../../src/fatura/kuyruk.js';
import { taslakAnahtari } from '../../src/fatura/plan.js';
import { topluAnahtari, topluPlan } from '../../src/fatura/topluPlan.js';
import { OneriUygulayici } from '../../src/oneri/uygula.js';
import type { DefterSonuc, DefterYazmaIstemcisi } from '../../src/showcase/defterYazma.js';
import type { FaturaMuafMakbuzu } from '../../src/showcase/faturaYazmaSemasi.js';
import { faturaKesiti, faturaKur, HEDEF, O, yeniOdeme } from './ortak.js';

type Muaf = NonNullable<DefterYazmaIstemcisi['faturaMuaf']>;
const makbuz = (id: string, revision: number, mutation_key: string): DefterSonuc<FaturaMuafMakbuzu> => ({
  ok: true,
  veri: {
    replay: false, mutation_key, receipt_id: '99999999-9999-4999-8999-999999999999', created_at: '2026-11-25T06:00:00.000Z',
    request_id: '99999999-9999-4999-8999-999999999998', result: { payment: { id, revision, invoice_exempt: true } },
  },
});
const sinif = (k: ReturnType<typeof faturaKur>, id: string) => k.fatura.kuyruk({}).satirlar.find((s) => s.odemeId === id);

function kur(faturaMuaf: Muaf = vi.fn<Muaf>(async (id, g) => makbuz(id, 3, g.mutation_key))) {
  const k = faturaKur('2026-11-25', faturaKesiti(), 'gerekmez');
  const hedef = { deger: HEDEF };
  const u = new OneriUygulayici({
    db: k.db, servis: k.oneri.servis, saat: () => k.durum.simdi, fatura: () => k.fatura, esitle: vi.fn(),
    defter: { hedef: () => hedef.deger, bitis: vi.fn(), hizmetGuncelle: vi.fn(), faturaMuaf },
    bag: { ekle: () => { throw new Error('Beklenmeyen bağ'); } }, yansimaHedefi: () => HEDEF, configOzeti: (h) => h,
  });
  const topluId = (): number => {
    const kart = k.oneri.servis.liste({ tur: 'fatura_toplu_muaf' }).kartlar[0];
    if (kart === undefined) throw new Error('toplu kart yok');
    return kart.id;
  };
  return { ...k, u, hedef, topluId };
}

describe('fatura varsayılanı', () => {
  it('`gerekmez` iken işaretsiz alacak doğrulanacak/kesilmedi/bekliyor sınıflarına düşmez ve kart açmaz', () => {
    const k = kur();
    try {
      expect(k.fatura.ayar()).toEqual({ gizli: false, varsayilan: 'gerekmez' });
      k.fatura.tara();
      expect(sinif(k, O.pesinat)).toMatchObject({ sinif: 'fatura_gerekmez', neden: null, varsayilanMuaf: true, gerekli: false });
      expect(sinif(k, O.hosting)).toMatchObject({ sinif: 'fatura_gerekmez', varsayilanMuaf: true });
      expect(sinif(k, O.bagis)).toMatchObject({ sinif: 'fatura_gerekmez', varsayilanMuaf: false });
      expect(sinif(k, O.ara)).toMatchObject({ varsayilanMuaf: false });
      expect(k.fatura.kuyruk({}).varsayilan).toBe('gerekmez');
      expect(k.fatura.depo.oneriId(taslakAnahtari(O.pesinat))).toBeNull();
    } finally {
      k.db.kapat();
    }
  });

  it('elle "gerekli" işareti ve faturalı ek iş kararı alacağı kuyruğa düşürür; null varsayılana döner', () => {
    const k = kur();
    try {
      expect(k.fatura.gerekli({ odemeId: O.pesinat, gerekli: true })).toEqual({ odemeId: O.pesinat, gerekli: true });
      expect(sinif(k, O.pesinat)).toMatchObject({ sinif: 'odendi_kesilmedi', gerekli: true, varsayilanMuaf: false });
      k.fatura.gerekli({ odemeId: O.pesinat, gerekli: null });
      expect(sinif(k, O.pesinat)).toMatchObject({ sinif: 'fatura_gerekmez' });
      // Faturalı ek iş kararından gelen ödeme: teklif → fiyat_ref → fiyat_karari.faturali.
      k.db.run("UPDATE odeme_yansima SET teklif_id = 't-1' WHERE id = ?", O.hosting);
      k.db.run(`INSERT INTO teklif_yansima(id, musteri_id, baslik, durum, toplam_kurus, para_birimi, nesil, cekildi_at, fiyat_ref)
        VALUES ('t-1', (SELECT musteri_id FROM odeme_yansima WHERE id = ?), 'T', 'kabul', 1, 'TRY', 1, 1, 'fk-x')`, O.hosting);
      k.db.run(`INSERT INTO fiyat_katalogu(surum, durum, kaynak, para_birimi, icerik_json, icerik_ozeti, dayanak_json, olusturma_at)
        VALUES (1, 'emekli', 'kalibrasyon', 'TRY', '{}', 'x', 'null', 1)`);
      k.db.run(`INSERT INTO fiyat_karari(ref, musteri_id, katalog_surumu, kapsam_kaynagi, girdi_json, girdi_ozeti, sonuc_json,
        para_birimi, onerilen_kurus, durum, faturali, olusturma_at) VALUES ('fk-x', 'm', 1, 'form', '{}', 'x', '{}', 'TRY', 1, 'teklif_yazildi', 1, 1)`);
      expect(sinif(k, O.hosting)).toMatchObject({ sinif: 'dogrulanacak', gerekli: true });
      expect(() => k.fatura.gerekli({ odemeId: '99999999-9999-4999-8999-999999999999', gerekli: true })).toThrow('Alacak yansımada yok');
    } finally {
      k.db.kapat();
    }
  });

  it('kuyruktan elle kart açmak işareti koyar; ayar `gerekli` olunca eski davranış döner', () => {
    const k = kur();
    try {
      const { oneriId } = k.fatura.kartAc(O.pesinat);
      expect(k.oneri.servis.kart(oneriId).veri).toMatchObject({ tur: 'fatura_taslagi', odemeId: O.pesinat, elle: true });
      expect(k.fatura.depo.gerekliIsaretler().get(O.pesinat)).toBe(true);
      expect(k.fatura.ayarKaydet('gerekli')).toEqual({ gizli: false, varsayilan: 'gerekli' });
      expect(sinif(k, O.hosting)).toMatchObject({ sinif: 'dogrulanacak', neden: 'sahiplik' });
      expect(k.oneri.servis.liste({ tur: 'fatura_toplu_muaf' }).kartlar).toEqual([]);
    } finally {
      k.db.kapat();
    }
  });
});

describe('toplu "fatura gerekmez" kartı', () => {
  it('yalnız varsayılanla muaf ödenmiş alacaklar; en çok 50, küme değişince anahtar değişir', () => {
    const k = kur();
    try {
      const g = k.fatura.girdi();
      const ek = Array.from({ length: 55 }, (_, i) => yeniOdeme(g, `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
        { durum: 'odendi', odeme_tarihi: '2025-05-01', tutar_kurus: 100 }));
      const kart = topluPlan(faturaAlacaklari({ ...g, odemeler: [...g.odemeler, ...ek] }));
      const v = kart?.veri as FaturaTopluMuafVerisi | undefined;
      expect(v).toMatchObject({ adet: 50, kalanAdet: 6, ilkOdemeTarihi: '2025-05-01' });
      expect(v?.odemeIdleri).not.toContain(O.hosting);
      expect(kart?.dedupeKey).toBe(topluAnahtari(v?.odemeIdleri ?? []));
      const az = topluPlan(faturaAlacaklari({ ...g, odemeler: [...g.odemeler, ...ek.slice(0, 3)] }));
      expect(az?.dedupeKey).not.toBe(kart?.dedupeKey);
      expect(topluPlan(faturaAlacaklari({ ...g, varsayilan: 'gerekli' }))).toBeNull();
    } finally {
      k.db.kapat();
    }
  });

  it('onaylı toplu kart alacakları sıralı yazar; tam başarıda `uygulandi` ve makbuz ödemeleri', async () => {
    const muaf = vi.fn<Muaf>(async (id, g) => makbuz(id, 3, g.mutation_key));
    const k = kur(muaf);
    try {
      k.fatura.tara();
      const id = k.topluId();
      expect(k.oneri.servis.kart(id).veri).toMatchObject({ tur: 'fatura_toplu_muaf', odemeIdleri: [O.pesinat], adet: 1 });
      const p = k.u.onizle({ oneriId: id, girdi: { eylem: 'showcase_fatura_toplu_gerekmez', gerekce: 'Geçmiş, fatura kesilmedi' } });
      const { kart } = await k.u.uygula({ oneriId: id, onayId: p.onayId ?? '', hash: p.hash ?? '' });
      expect(kart.durum).toBe('uygulandi');
      expect(muaf).toHaveBeenCalledTimes(1);
      expect(muaf.mock.calls[0]?.[1]).toMatchObject({ exempt: true, reason: 'Geçmiş, fatura kesilmedi', expected_revision: 2 });
      expect(muaf.mock.calls[0]?.[1].mutation_key).toMatch(/:001$/);
      const sonuc = JSON.parse(k.db.get<{ s: string }>('SELECT sonuc_json AS s FROM musteri_oneri WHERE id = ?', id)?.s ?? '{}');
      expect(sonuc).toMatchObject({ ozet: { tamam: 1, ret: 0 }, makbuz: { result: { payments: [{ id: O.pesinat, revision: 3 }] } } });
    } finally {
      k.db.kapat();
    }
  });

  it('bölünen alacağın kalan parçaları üst parçanın elle "fatura gerekli" işaretini devralır; kendi işareti önceliklidir', () => {
    const k = kur();
    const kalan = 'e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1';
    const kalanKalani = 'e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2';
    const sutunlar = k.db.all<{ name: string }>('PRAGMA table_info(odeme_yansima)').map((c) => c.name).filter((c) => c !== 'id' && c !== 'bolunen_id');
    for (const [id, ust] of [[kalan, O.ara], [kalanKalani, kalan]] as const) {
      k.db.run(`INSERT INTO odeme_yansima (id, bolunen_id, ${sutunlar.join(', ')}) SELECT ?, ?, ${sutunlar.join(', ')}
        FROM odeme_yansima WHERE id = ?`, id, ust, O.ara);
    }
    const gerekli = () => faturaGerekliMiKur(k.db);
    expect([gerekli()(kalan), gerekli()(kalanKalani)]).toEqual([false, false]);
    k.db.run('INSERT INTO odeme_yerel(odeme_id, fatura_gerekli, guncelleme_at) VALUES (?, 1, 0)', O.ara);
    expect([gerekli()(O.ara), gerekli()(kalan), gerekli()(kalanKalani)]).toEqual([true, true, true]);
    k.db.run('INSERT INTO odeme_yerel(odeme_id, fatura_gerekli, guncelleme_at) VALUES (?, 0, 0)', kalan);
    expect([gerekli()(kalan), gerekli()(kalanKalani)]).toEqual([false, false]);
  });
});
