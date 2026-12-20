// Dalga 5b inceleme regresyonları: toplu muafiyette arada "gerekli" işaretlenen alacak atlanır, yeni küme yeni anahtar
// alır, makbuz bekleyen kartın alacakları yeni karta girmez; "gerekli" geri alınınca elle kart kapanır; müşteri
// sayacı kuyruktaki varsayılanla aynı kararı verir.
import { describe, expect, it, vi } from 'vitest';
import { faturaGerekliMiKur } from '../../src/fatura/isaret.js';
import { taslakAnahtari } from '../../src/fatura/plan.js';
import { faturaHaritasi, listeSatiri } from '../../src/musteri/gorunum.js';
import { OneriUygulayici } from '../../src/oneri/uygula.js';
import type { DefterSonuc, DefterYazmaIstemcisi } from '../../src/showcase/defterYazma.js';
import type { ShowcaseKesitV4Odemesi } from '../../src/showcase/kesitSemasi.js';
import { faturaKesiti, faturaKur, HEDEF, M1, O } from './ortak.js';

type Muaf = NonNullable<DefterYazmaIstemcisi['faturaMuaf']>;
const E = ['e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1', 'e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2'];
const tamam = (id: string, mutation_key: string): DefterSonuc<unknown> => ({
  ok: true, veri: { replay: false, mutation_key, result: { payment: { id, revision: 9, invoice_exempt: true } } },
});
const belirsiz: DefterSonuc<unknown> = { ok: false, kod: 'ag_hatasi', belirsiz: true, erisimYok: false };

function kur(yanit: (id: string, anahtar: string) => DefterSonuc<unknown>) {
  const kesit = faturaKesiti();
  const temel = kesit.payments.find((o) => o.id === O.pesinat) as ShowcaseKesitV4Odemesi | undefined;
  if (temel === undefined) throw new Error('Fixture alacağı eksik');
  for (const id of E) kesit.payments.push({ ...temel, id, revision: 1 });
  kesit.counts.payments += E.length;
  const k = faturaKur('2026-11-25', kesit, 'gerekmez');
  const muaf = vi.fn<Muaf>(async (id, g) => yanit(id, g.mutation_key) as Awaited<ReturnType<Muaf>>);
  const u = new OneriUygulayici({
    db: k.db, servis: k.oneri.servis, saat: () => k.durum.simdi, fatura: () => k.fatura, esitle: vi.fn(),
    defter: { hedef: () => HEDEF, bitis: vi.fn(), hizmetGuncelle: vi.fn(), faturaMuaf: muaf },
    bag: { ekle: () => { throw new Error('Beklenmeyen bağ'); } }, yansimaHedefi: () => HEDEF, configOzeti: (h) => h,
  });
  k.fatura.tara();
  const kartId = (): number => {
    const kart = k.oneri.servis.liste({ tur: 'fatura_toplu_muaf' }).kartlar[0];
    if (kart === undefined) throw new Error('toplu kart yok');
    return kart.id;
  };
  const onizle = (id: number) => u.onizle({ oneriId: id, girdi: { eylem: 'showcase_fatura_toplu_gerekmez', gerekce: 'Geçmiş ödemeler' } });
  const sonuc = (id: number) => JSON.parse(k.db.get<{ s: string }>('SELECT sonuc_json AS s FROM musteri_oneri WHERE id = ?', id)?.s ?? '{}') as
    { ilerleme?: Record<string, string>; ozet?: { tamam: number; ret: number } };
  return { ...k, u, muaf, kartId, onizle, sonuc };
}

describe('toplu muafiyet sağlamlığı', () => {
  it('gönderim sürerken "fatura gerekli" işaretlenen alacağa muafiyet yazılmaz', async () => {
    const ortak: { k?: ReturnType<typeof kur> } = {};
    const k = kur((id, a) => {
      // İlk kalem gittikten sonra kullanıcı E2'yi "gerekli" işaretler.
      if (id === O.pesinat) ortak.k?.fatura.depo.gerekliYaz(E[1] ?? '', true, 1);
      return tamam(id, a);
    });
    ortak.k = k;
    try {
      const id = k.kartId();
      const p = k.onizle(id);
      const { kart } = await k.u.uygula({ oneriId: id, onayId: p.onayId ?? '', hash: p.hash ?? '' });
      expect(kart).toMatchObject({ durum: 'uygulandi', topluOzet: { tamam: 2, ret: 1 } });
      expect(k.muaf.mock.calls.map((c) => c[0])).toEqual([O.pesinat, E[0]]);
      expect(k.sonuc(id)).toMatchObject({ ozet: { tamam: 2, ret: 1 }, ilerleme: { [E[1] ?? '']: 'atlandi:uygun_degil' } });
    } finally {
      k.db.kapat();
    }
  });

  it('aynı kartta beklenen revizyon değişince yeni onay yeni yazım anahtarı alır', () => {
    const k = kur(tamam);
    try {
      const id = k.kartId();
      k.onizle(id);
      const anahtar = () => k.db.get<{ m: string }>('SELECT mutation_key AS m FROM musteri_oneri WHERE id = ?', id)?.m;
      const ilk = anahtar();
      k.db.run('UPDATE odeme_yansima SET revizyon = 4 WHERE id = ?', E[0] ?? '');
      k.fatura.tara();
      expect(k.kartId()).toBe(id);
      k.onizle(id);
      expect(anahtar()).not.toBe(ilk);
    } finally {
      k.db.kapat();
    }
  });

  it('makbuz bekleyen toplu kartın alacakları eşitlemeden sonra yeni karta girmez', async () => {
    const k = kur((id, a) => (id === E[0] ? belirsiz : tamam(id, a)));
    try {
      const id = k.kartId();
      const p = k.onizle(id);
      expect((await k.u.uygula({ oneriId: id, onayId: p.onayId ?? '', hash: p.hash ?? '' })).kart.durum).toBe('uygulaniyor');
      // Eşitleme: ilk kalem Showcase'te muaf görünür; küme değişir.
      k.db.run("UPDATE odeme_yansima SET fatura_muaf_gerekce = 'Geçmiş ödemeler' WHERE id = ?", O.pesinat);
      k.fatura.tara();
      const acik = k.oneri.servis.liste({ tur: 'fatura_toplu_muaf' }).kartlar.filter((c) => c.id !== id);
      for (const c of acik) {
        if (c.veri.tur !== 'fatura_toplu_muaf') continue;
        expect(c.veri.odemeIdleri).not.toContain(E[0]);
        expect(c.veri.odemeIdleri).not.toContain(E[1]);
      }
    } finally {
      k.db.kapat();
    }
  });

  it('"gerekli" geri alınınca elle açılan taslak kartı kapanır', () => {
    const k = kur(tamam);
    try {
      const { oneriId } = k.fatura.kartAc(O.pesinat);
      expect(k.oneri.servis.kart(oneriId).durum).toBe('acik');
      k.fatura.gerekli({ odemeId: O.pesinat, gerekli: false });
      expect(k.oneri.servis.kart(oneriId).durum).toBe('gecersiz');
      expect(k.fatura.depo.elleOdemeler().has(O.pesinat)).toBe(false);
      expect(k.fatura.depo.oneriId(taslakAnahtari(O.pesinat))).toBe(oneriId);
    } finally {
      k.db.kapat();
    }
  });

  it('müşteri sayacı varsayılan "gerekmez" alacağı kesilmemiş saymaz; "gerekli" işareti sayar', () => {
    const k = kur(tamam);
    try {
      const m = k.musteri.musteri(M1);
      if (m === null) throw new Error('müşteri yok');
      const adet = () => listeSatiri(m, k.musteri.hizmetler(M1), k.musteri.odemeler(M1), '2026-11-25',
        faturaHaritasi(k.musteri.faturalar(M1)), faturaGerekliMiKur(k.db)).kesilmemisFaturaAdedi ?? -1;
      const once = adet();
      const kuyrukta = k.fatura.kuyruk({}).satirlar.filter((s) => s.musteriId === M1 && s.sinif === 'odendi_kesilmedi').length;
      expect(once).toBeGreaterThanOrEqual(kuyrukta);
      k.fatura.gerekli({ odemeId: O.pesinat, gerekli: true });
      expect(adet()).toBe(once + 1);
    } finally {
      k.db.kapat();
    }
  });
});
