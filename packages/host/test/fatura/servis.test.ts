import type { OneriGirdisi } from '@ofis/contracts';
import { describe, expect, it, vi } from 'vitest';
import { faturaOnizle } from '../../src/fatura/onizleme.js';
import { taslakAnahtari } from '../../src/fatura/plan.js';
import { FaturaHatasi } from '../../src/fatura/servis.js';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { OneriUygulayici } from '../../src/oneri/uygula.js';
import type { DefterSonuc, DefterYazmaIstemcisi } from '../../src/showcase/defterYazma.js';
import { BakimServisi } from '../../src/bakim/servis.js';
import { ShowcaseKesitSemasi, type ShowcaseKesitV4Odemesi } from '../../src/showcase/kesitSemasi.js';
import { C1, faturaKesiti, faturaKur, gunAni, HEDEF, O } from './ortak.js';

const E1 = 'e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1';
const bag = () => ({ hedef: HEDEF, ozet: HEDEF });
function kesitIkiAlacakla() {
  const kesit = faturaKesiti();
  const temel = kesit.payments.find((o) => o.id === O.ara) as ShowcaseKesitV4Odemesi | undefined;
  if (temel === undefined) throw new Error('Fixture alacağı eksik');
  kesit.payments.push({ ...temel, id: E1, invoice_id: null, due_date: '2026-12-01', amount_minor: 250000, revision: 1 });
  kesit.counts.payments += 1;
  return kesit;
}
const hataKodu = (f: () => unknown): string => {
  try {
    f();
  } catch (e) {
    if (e instanceof IpcHatasi || e instanceof FaturaHatasi) return e.kod;
    throw e;
  }
  return 'basarili';
};

describe('fatura servisi', () => {
  it('yalnız güncel v4 yansımada hazır; bakım v3 ve v4 ile hazır', () => {
    const k = faturaKur();
    try {
      const bakim = new BakimServisi(k.musteri, k.oneri.servis, () => k.durum.guncel, () => k.durum.simdi);
      expect(k.fatura.hazirMi()).toBe(true);
      expect(bakim.hazirMi()).toBe(true);
      k.durum.guncel = false;
      expect(k.fatura.tara()).toMatchObject({ acilanAdet: 0 });
      expect(k.fatura.kuyruk({})).toMatchObject({ gizli: false, hazir: false, satirlar: [] });
      k.durum.guncel = true;
      // Aynı veri v3 olarak: fatura dizisi ve ödemenin fatura alanları yok.
      const ham = JSON.parse(JSON.stringify(faturaKesiti())) as Record<string, unknown> & { payments: Record<string, unknown>[] };
      delete ham['invoices'];
      for (const o of ham.payments) for (const a of ['invoice_id', 'invoice_exempt_reason', 'invoice_exempt_at']) delete o[a];
      const v3 = ShowcaseKesitSemasi.parse({ ...ham, schema_version: 3, counts: { customers: 2, services: 3, payments: 7, proposals: 1 } });
      k.musteri.kesitUygula(v3, HEDEF, k.durum.simdi);
      expect(k.fatura.hazirMi()).toBe(false);
      expect(bakim.hazirMi()).toBe(true);
    } finally {
      k.db.kapat();
    }
  });

  it('başlangıç günü ilk taramada yazılır ve değişmez; tarama aynı gün ve nesilde iş yapmaz', () => {
    const k = faturaKur('2026-11-25', kesitIkiAlacakla());
    try {
      const olay = vi.spyOn(k.oneri.servis, 'olay');
      expect(k.fatura.tara()).toMatchObject({ acilanAdet: 2, kapananAdet: 0 });
      expect(k.fatura.depo.taramaIzi()).toMatchObject({ kart_baslangic_gunu: '2026-11-25', son_tarama_gunu: '2026-11-25' });
      expect(olay).toHaveBeenCalledTimes(1);
      k.durum.simdi = gunAni('2026-11-26');
      k.fatura.gunlukTik();
      expect(k.fatura.depo.taramaIzi()).toMatchObject({ kart_baslangic_gunu: '2026-11-25', son_tarama_gunu: '2026-11-26' });
      expect(k.fatura.tara()).toMatchObject({ acilanAdet: 0, kapananAdet: 0 });
      expect(k.oneri.servis.liste().acikSayilari).toMatchObject({ fatura_taslagi: 1, fatura_kesim: 1 });
    } finally {
      k.db.kapat();
    }
  });

  it('önizleme girdileri: birleşebilir dışı alacak, gelecek tarih ve kart dışı eylem reddedilir', () => {
    const k = faturaKur('2026-11-25', kesitIkiAlacakla());
    try {
      k.fatura.tara();
      const satir = (anahtar: string) => {
        const s = k.oneri.servis.liste().kartlar.find((x) => k.oneri.servis.satir(x.id)?.dedupe_key === anahtar);
        const r = s === undefined ? null : k.oneri.servis.satir(s.id);
        if (r === null) throw new Error('Kart eksik');
        return r;
      };
      const taslak = satir(taslakAnahtari(E1));
      const onizle = (s: typeof taslak, g: OneriGirdisi) => () => faturaOnizle(k.fatura, s, g, bag);
      expect(hataKodu(onizle(taslak, { eylem: 'showcase_fatura_taslak', belgeTuru: 'e_arsiv', ekOdemeIdleri: [O.hosting], not: null })))
        .toBe('girdi_gecersiz');
      expect(hataKodu(onizle(taslak, { eylem: 'showcase_fatura_iptal', gerekce: 'Yanlış' }))).toBe('girdi_gecersiz');
      expect(hataKodu(onizle(taslak, { eylem: 'showcase_bol', ilkKurus: 1 }))).toBe('girdi_gecersiz');
      const { istek, degisiklik } = faturaOnizle(k.fatura, taslak,
        { eylem: 'showcase_fatura_taslak', belgeTuru: 'kagit', ekOdemeIdleri: [O.pesinat], not: 'Kasım' }, bag);
      expect(istek).toMatchObject({ tur: 'fatura_taslak', odemeId: E1, govde: { total_minor: 3250000, type: 'kagit', note: 'Kasım',
        payments: [{ id: O.pesinat, expected_revision: 2 }, { id: E1, expected_revision: 1 }] } });
      expect(degisiklik.alanlar.length).toBeLessThanOrEqual(8);
      const kesim = satir(`fatura:kesim:${C1}`);
      const kesildi = { eylem: 'showcase_fatura_kesildi', belgeTuru: 'e_arsiv', belgeNo: 'GIB1', ettn: null, kdvOraniBp: null, kdvKurus: null } as const;
      expect(hataKodu(onizle(kesim, { ...kesildi, tarih: '2026-11-26' }))).toBe('girdi_gecersiz');
      expect(hataKodu(onizle(kesim, { ...kesildi, tarih: '2014-12-31' }))).toBe('girdi_gecersiz');
      expect(faturaOnizle(k.fatura, kesim, { ...kesildi, tarih: '2026-11-25' }, bag).degisiklik.alanlar).toHaveLength(7);
    } finally {
      k.db.kapat();
    }
  });

  it('çoklu revizyon: ek alacağın revizyonu değişince gönderim olmaz, kart bayatlar', async () => {
    const kesit = kesitIkiAlacakla();
    const k = faturaKur('2026-11-25', kesit);
    try {
      k.fatura.tara();
      const s = k.oneri.servis.liste().kartlar.find((x) => k.oneri.servis.satir(x.id)?.dedupe_key === taslakAnahtari(E1));
      if (s === undefined) throw new Error('Kart eksik');
      const faturaTaslak = vi.fn<NonNullable<DefterYazmaIstemcisi['faturaTaslak']>>(async () => ({ ok: false, kod: 'x', belirsiz: false, erisimYok: false }) as DefterSonuc<never>);
      const u = new OneriUygulayici({
        db: k.db, servis: k.oneri.servis, saat: () => k.durum.simdi, fatura: () => k.fatura, esitle: () => undefined,
        defter: { hedef: () => HEDEF, bitis: vi.fn(), hizmetGuncelle: vi.fn(), faturaTaslak },
        bag: { ekle: () => { throw new Error('Beklenmeyen bağ'); } }, yansimaHedefi: () => HEDEF, configOzeti: (h) => h,
      });
      const p = u.onizle({ oneriId: s.id, girdi: { eylem: 'showcase_fatura_taslak', belgeTuru: 'e_arsiv', ekOdemeIdleri: [O.pesinat], not: null } });
      const pesinat = kesit.payments.find((o) => o.id === O.pesinat) as ShowcaseKesitV4Odemesi | undefined;
      if (pesinat === undefined) throw new Error('Fixture alacağı eksik');
      pesinat.revision = 3;
      k.musteri.kesitUygula({ ...kesit, content_hash: 'b'.repeat(64) }, HEDEF, k.durum.simdi);
      await expect(u.uygula({ oneriId: s.id, onayId: p.onayId ?? '', hash: p.hash ?? '' })).rejects.toMatchObject({ kod: 'onizleme_bayat' });
      expect(faturaTaslak).not.toHaveBeenCalled();
      expect(k.oneri.servis.kart(s.id).durum).toBe('acik');
      expect(() => k.oneri.servis.reddet({ oneriId: s.id })).toThrow(expect.objectContaining({ kod: 'reddedilemez' }));
    } finally {
      k.db.kapat();
    }
  });

  it('elle kart: uygun olmayan alacakta kayıt bırakmaz; v4 değilse yansima_eski', () => {
    const k = faturaKur();
    try {
      expect(hataKodu(() => k.fatura.kartAc(O.hosting))).toBe('fatura_uygun_degil');
      expect(hataKodu(() => k.fatura.kartAc(O.bakimOdendi))).toBe('fatura_uygun_degil');
      expect(k.fatura.depo.elleOdemeler().size).toBe(0);
      const { oneriId } = k.fatura.kartAc(O.pesinat);
      expect(k.oneri.servis.kart(oneriId)).toMatchObject({ tur: 'fatura_taslagi', veri: { elle: true, odemeId: O.pesinat } });
      expect(k.fatura.kartAc(O.pesinat).oneriId).toBe(oneriId);
      k.durum.guncel = false;
      expect(hataKodu(() => k.fatura.kartAc(O.pesinat))).toBe('yansima_eski');
    } finally {
      k.db.kapat();
    }
  });
});
