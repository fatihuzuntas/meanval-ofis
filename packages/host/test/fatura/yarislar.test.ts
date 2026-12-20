import { describe, expect, it, vi } from 'vitest';
import { kesimAnahtari, taslakAnahtari } from '../../src/fatura/plan.js';
import { OneriUygulayici } from '../../src/oneri/uygula.js';
import type { DefterSonuc, DefterYazmaIstemcisi } from '../../src/showcase/defterYazma.js';
import type { FaturaMuafMakbuzu } from '../../src/showcase/faturaYazmaSemasi.js';
import { ShowcaseKesitSemasi, type ShowcaseKesit, type ShowcaseKesitV4Odemesi } from '../../src/showcase/kesitSemasi.js';
import { C1, faturaKesiti, faturaKur, HEDEF, O } from './ortak.js';

const E1 = 'e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1';
type Muaf = NonNullable<DefterYazmaIstemcisi['faturaMuaf']>;

function kesitE1(): ShowcaseKesit {
  const kesit = faturaKesiti();
  const temel = kesit.payments.find((o) => o.id === O.ara) as ShowcaseKesitV4Odemesi | undefined;
  if (temel === undefined) throw new Error('Fixture alacağı eksik');
  kesit.payments.push({ ...temel, id: E1, invoice_id: null, due_date: '2026-12-01', amount_minor: 250000, revision: 1 });
  kesit.counts.payments += 1;
  return kesit;
}

const makbuz = (id: string, revision: number, mutation_key: string): DefterSonuc<FaturaMuafMakbuzu> => ({
  ok: true,
  veri: {
    replay: false, mutation_key, receipt_id: '99999999-9999-4999-8999-999999999999', created_at: '2026-11-25T06:00:00.000Z',
    request_id: '99999999-9999-4999-8999-999999999998', result: { payment: { id, revision, invoice_exempt: true } },
  },
});

function kur(kesit: ShowcaseKesit, faturaMuaf: Muaf) {
  const k = faturaKur('2026-11-25', kesit);
  const esitle = vi.fn();
  const u = new OneriUygulayici({
    db: k.db, servis: k.oneri.servis, saat: () => k.durum.simdi, fatura: () => k.fatura, esitle,
    defter: { hedef: () => HEDEF, bitis: vi.fn(), hizmetGuncelle: vi.fn(), faturaMuaf },
    bag: { ekle: () => { throw new Error('Beklenmeyen bağ'); } }, yansimaHedefi: () => HEDEF, configOzeti: (h) => h,
  });
  const kartId = (odemeId: string): number => {
    const id = k.fatura.depo.oneriId(taslakAnahtari(odemeId));
    if (id === null) throw new Error('Kart eksik');
    return id;
  };
  const muafUygula = async (odemeId: string) => {
    const p = u.onizle({ oneriId: kartId(odemeId), girdi: { eylem: 'showcase_fatura_gerekmez', gerekce: 'Belgeli masraf iadesi' } });
    return u.uygula({ oneriId: kartId(odemeId), onayId: p.onayId ?? '', hash: p.hash ?? '' });
  };
  return { ...k, u, esitle, kartId, muafUygula };
}

/** Kesiti yeniden uygular: `degistir` verilmezse içerik aynı (yalnız çekim zamanı ilerler). */
function yenidenCek(k: ReturnType<typeof kur>, kesit: ShowcaseKesit, ozet: string): void {
  k.durum.simdi += 60_000;
  k.musteri.kesitUygula(ShowcaseKesitSemasi.parse({ ...kesit, content_hash: ozet.repeat(64) }), HEDEF, k.durum.simdi);
  k.fatura.tara();
}

describe('fatura kartı yarışları', () => {
  it('yazımdan önce başlamış geç çekim uygulanmış kartı yeniden açmaz; yansıyan değişiklik kartı kapatır', async () => {
    const kesit = kesitE1();
    const k = kur(kesit, vi.fn<Muaf>(async (id, g) => makbuz(id, 2, g.mutation_key)));
    try {
      k.fatura.tara();
      expect((await k.muafUygula(E1)).kart.durum).toBe('uygulandi');
      // Eski içerik (revizyon 1), çekim zamanı karardan sonra.
      yenidenCek(k, kesit, 'a');
      expect(k.oneri.servis.kart(k.kartId(E1)).durum).toBe('uygulandi');
      const o = kesit.payments.find((x) => x.id === E1) as ShowcaseKesitV4Odemesi;
      Object.assign(o, { revision: 2, invoice_exempt_reason: 'Belgeli masraf iadesi', invoice_exempt_at: '2026-11-25T06:00:00.000Z' });
      yenidenCek(k, kesit, 'b');
      expect(k.oneri.servis.kart(k.kartId(E1)).durum).toBe('uygulandi');
    } finally {
      k.db.kapat();
    }
  });

  it('elle açılan kartta "fatura gerekmez" uygulanınca kaldırma kartı kendiliğinden açılmaz', async () => {
    const kesit = faturaKesiti();
    const k = kur(kesit, vi.fn<Muaf>(async (id, g) => makbuz(id, 2, g.mutation_key)));
    try {
      k.fatura.kartAc(O.pesinat);
      expect((await k.muafUygula(O.pesinat)).kart.durum).toBe('uygulandi');
      const o = kesit.payments.find((x) => x.id === O.pesinat) as ShowcaseKesitV4Odemesi;
      Object.assign(o, { revision: 2, invoice_exempt_reason: 'Belgeli masraf iadesi', invoice_exempt_at: '2026-11-25T06:00:00.000Z' });
      yenidenCek(k, kesit, 'c');
      expect(k.oneri.servis.kart(k.kartId(O.pesinat)).durum).toBe('uygulandi');
      expect(k.fatura.depo.elleOdemeler().has(O.pesinat)).toBe(false);
      // Kaldırma ancak yeni elle açılışla gelir.
      const { oneriId } = k.fatura.kartAc(O.pesinat);
      expect(k.oneri.servis.kart(oneriId)).toMatchObject({ durum: 'acik', veri: { muaf: true, eylemler: ['showcase_fatura_gerekmez_kaldir'] } });
    } finally {
      k.db.kapat();
    }
  });

  it.each([null, 0])('tutarı %s olan muaf alacağın muafiyeti elle kaldırılabilir', (tutar) => {
    const kesit = faturaKesiti();
    const o = kesit.payments.find((x) => x.id === O.bagis) as ShowcaseKesitV4Odemesi;
    o.amount_minor = tutar;
    const k = kur(kesit, vi.fn<Muaf>());
    try {
      const { oneriId } = k.fatura.kartAc(O.bagis);
      expect(k.oneri.servis.kart(oneriId)).toMatchObject({ veri: { muaf: true, tutarKurus: null, eylemler: ['showcase_fatura_gerekmez_kaldir'] } });
      const p = k.u.onizle({ oneriId, girdi: { eylem: 'showcase_fatura_gerekmez_kaldir' } });
      expect(p.degisiklik.alanlar).toContainEqual({ alan: 'invoice_exempt', onceki: 'true', yeni: 'false' });
    } finally {
      k.db.kapat();
    }
  });

  it('taslak faturaya bağlı satır kendi kesim kartını, ortak müşterideki satır elle kartı açar', () => {
    const k = kur(faturaKesiti(), vi.fn<Muaf>());
    try {
      k.fatura.tara();
      expect(k.fatura.kuyruk({}).satirlar.find((s) => s.odemeId === O.tasarim)?.kartAcilabilir).toBe(true);
      expect(k.fatura.kartAc(O.tasarim).oneriId).toBe(k.fatura.depo.oneriId(kesimAnahtari(C1)));
      k.db.run("UPDATE musteri_yansima SET iliski = 'ortak_uzerinden'");
      const satir = k.fatura.kuyruk({}).satirlar.find((s) => s.odemeId === O.pesinat);
      expect(satir).toMatchObject({ sinif: 'dogrulanacak', neden: 'ortak', kartAcilabilir: true });
      expect(k.fatura.kuyruk({}).satirlar.find((s) => s.odemeId === O.hosting)?.kartAcilabilir).toBe(false);
    } finally {
      k.db.kapat();
    }
  });

  it('sunucu revizyon çakışmasında kart açılır ve eşitleme tetiklenir', async () => {
    const k = kur(kesitE1(), vi.fn<Muaf>(async () => ({ ok: false, kod: 'revision_conflict', httpDurum: 409, belirsiz: false, erisimYok: false })));
    try {
      k.fatura.tara();
      await expect(k.muafUygula(E1)).rejects.toMatchObject({ kod: 'onizleme_bayat' });
      expect(k.oneri.servis.kart(k.kartId(E1)).durum).toBe('acik');
      expect(k.esitle).toHaveBeenCalledTimes(1);
    } finally {
      k.db.kapat();
    }
  });

  it('güncel kesit v3e dönünce karar bekleyen fatura kartları kapanır', () => {
    const k = kur(kesitE1(), vi.fn<Muaf>());
    try {
      k.fatura.tara();
      expect(k.oneri.servis.liste().kartlar.filter((c) => c.tur.startsWith('fatura_')).length).toBeGreaterThan(0);
      const ham = JSON.parse(JSON.stringify(kesitE1())) as Record<string, unknown> & { payments: Record<string, unknown>[] };
      delete ham['invoices'];
      for (const o of ham.payments) for (const a of ['invoice_id', 'invoice_exempt_reason', 'invoice_exempt_at']) delete o[a];
      const counts = { ...(ham['counts'] as Record<string, number>) };
      delete counts['invoices'];
      k.musteri.kesitUygula(ShowcaseKesitSemasi.parse({ ...ham, schema_version: 3, counts }), HEDEF, k.durum.simdi + 1);
      expect(k.fatura.tara()).toMatchObject({ acilanAdet: 0 });
      expect(k.oneri.servis.liste().kartlar.filter((c) => c.tur.startsWith('fatura_'))).toHaveLength(0);
    } finally {
      k.db.kapat();
    }
  });
});

describe('fatura kartı yük bütçesi', () => {
  it('çok sayıda uzun açıklamalı alacakta oneri.liste IPC çerçevesine sığar, birleşebilir açıklaması kısalır', () => {
    const kesit = faturaKesiti();
    const temel = kesit.payments.find((o) => o.id === O.ara) as ShowcaseKesitV4Odemesi | undefined;
    if (temel === undefined) throw new Error('Fixture alacağı eksik');
    for (let i = 0; i < 300; i += 1) {
      const id = `f0f0f0f0-f0f0-4f0f-8f0f-${String(i).padStart(12, '0')}`;
      kesit.payments.push({ ...temel, id, invoice_id: null, due_date: '2026-12-01', amount_minor: 1000 + i, revision: 1, description: 'x'.repeat(500) });
    }
    kesit.counts.payments = kesit.payments.length;
    const k = kur(kesit, vi.fn<Muaf>());
    try {
      k.fatura.tara();
      const liste = k.oneri.servis.liste();
      expect(Buffer.byteLength(JSON.stringify(liste), 'utf8')).toBeLessThan(1_048_576 - 50_000);
      expect(liste.kirpildi).toBe(true);
      const kart = liste.kartlar.find((c) => c.veri.tur === 'fatura_taslagi');
      expect(kart?.veri.tur === 'fatura_taslagi' ? kart.veri.birlesebilir.every((b) => b.aciklama.length <= 120) : false).toBe(true);
    } finally {
      k.db.kapat();
    }
  });
});
