// Toplu "fatura gerekmez" yürütücüsü: kalem başına `<anahtar>:<sıra>`, kalıcı ilerleme, kesin retten sonra sürer,
// belirsizde durur ve `makbuzAl` aynı anahtarlarla kaldığı yerden devam eder; hedef değişirse gönderim olmaz.
import { describe, expect, it, vi } from 'vitest';
import { kalemAnahtari } from '../../src/oneri/topluGonder.js';
import { OneriUygulayici } from '../../src/oneri/uygula.js';
import type { DefterSonuc, DefterYazmaIstemcisi } from '../../src/showcase/defterYazma.js';
import type { ShowcaseKesitV4Odemesi } from '../../src/showcase/kesitSemasi.js';
import { faturaKesiti, faturaKur, HEDEF, O } from '../fatura/ortak.js';

type Muaf = NonNullable<DefterYazmaIstemcisi['faturaMuaf']>;
const E = ['e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1', 'e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2'];
const tamam = (id: string, mutation_key: string): DefterSonuc<unknown> => ({
  ok: true, veri: { replay: false, mutation_key, result: { payment: { id, revision: 9, invoice_exempt: true } } },
});
const ret = (kod: string): DefterSonuc<unknown> => ({ ok: false, kod, httpDurum: 409, belirsiz: false, erisimYok: false });
const belirsiz: DefterSonuc<unknown> = { ok: false, kod: 'ag_hatasi', belirsiz: true, erisimYok: false };

function kur(yanit: (id: string, anahtar: string) => DefterSonuc<unknown>) {
  const kesit = faturaKesiti();
  const temel = kesit.payments.find((o) => o.id === O.pesinat) as ShowcaseKesitV4Odemesi | undefined;
  if (temel === undefined) throw new Error('Fixture alacağı eksik');
  for (const id of E) kesit.payments.push({ ...temel, id, revision: 1 });
  kesit.counts.payments += E.length;
  const k = faturaKur('2026-11-25', kesit, 'gerekmez');
  const muaf = vi.fn<Muaf>(async (id, g) => yanit(id, g.mutation_key) as Awaited<ReturnType<Muaf>>);
  const hedef = { deger: HEDEF };
  const u = new OneriUygulayici({
    db: k.db, servis: k.oneri.servis, saat: () => k.durum.simdi, fatura: () => k.fatura, esitle: vi.fn(),
    defter: { hedef: () => hedef.deger, bitis: vi.fn(), hizmetGuncelle: vi.fn(), faturaMuaf: muaf },
    bag: { ekle: () => { throw new Error('Beklenmeyen bağ'); } }, yansimaHedefi: () => HEDEF, configOzeti: (h) => h,
  });
  k.fatura.tara();
  const kart = k.oneri.servis.liste({ tur: 'fatura_toplu_muaf' }).kartlar[0];
  if (kart === undefined) throw new Error('toplu kart yok');
  const uygula = async () => {
    const p = u.onizle({ oneriId: kart.id, girdi: { eylem: 'showcase_fatura_toplu_gerekmez', gerekce: 'Geçmiş ödemeler' } });
    return u.uygula({ oneriId: kart.id, onayId: p.onayId ?? '', hash: p.hash ?? '' });
  };
  const sonuc = () => JSON.parse(k.db.get<{ s: string }>('SELECT sonuc_json AS s FROM musteri_oneri WHERE id = ?', kart.id)?.s ?? '{}') as
    { ilerleme?: Record<string, string>; ozet?: { tamam: number; ret: number }; hata?: { kod: string } };
  return { ...k, u, muaf, hedef, id: kart.id, uygula, sonuc };
}

describe('toplu fatura muafiyeti yürütücüsü', () => {
  it('ortadaki kesin ret kalemi atlanır, döngü sürer; kart `uygulandi`', async () => {
    const k = kur((id, a) => (id === E[0] ? ret('revision_conflict') : tamam(id, a)));
    try {
      expect((await k.uygula()).kart.durum).toBe('uygulandi');
      expect(k.muaf).toHaveBeenCalledTimes(3);
      expect(k.sonuc()).toMatchObject({ ozet: { tamam: 2, ret: 1 }, ilerleme: { [E[0] ?? '']: 'ret:revision_conflict' } });
      const anahtarlar = k.muaf.mock.calls.map((c) => c[1].mutation_key);
      expect(anahtarlar.map((a) => a.slice(-4))).toEqual([':001', ':002', ':003']);
    } finally {
      k.db.kapat();
    }
  });

  it('belirsiz yanıtta durur; `makbuzAl` aynı anahtarla kaldığı yerden sürer, biten kalem yinelenmez', async () => {
    let kes = true;
    const k = kur((id, a) => (id === E[1] && kes ? belirsiz : tamam(id, a)));
    try {
      const ilk = await k.uygula();
      expect(ilk.kart).toMatchObject({ durum: 'uygulaniyor', bekleyenMakbuz: true, hata: 'ag_hatasi' });
      // Sıra kimliğe göre: peşinat, E1, E2; E2 belirsiz.
      expect(k.muaf).toHaveBeenCalledTimes(3);
      const duranAnahtar = k.muaf.mock.calls[2]?.[1].mutation_key;
      kes = false;
      expect((await k.u.makbuzAl({ oneriId: k.id })).kart.durum).toBe('uygulandi');
      expect(k.muaf).toHaveBeenCalledTimes(4);
      expect(k.muaf.mock.calls[3]?.[1].mutation_key).toBe(duranAnahtar);
      expect(k.muaf.mock.calls.filter((c) => c[0] === E[0])).toHaveLength(1);
      expect(k.sonuc().ozet).toEqual({ tamam: 3, ret: 0 });
    } finally {
      k.db.kapat();
    }
  });

  it('hedef değişirse sonraki kalem gönderilmez; kart makbuz bekler, makbuz ilk hedefi ister', async () => {
    const ortak: { k?: ReturnType<typeof kur> } = {};
    const k = kur((id, a) => {
      if (ortak.k !== undefined) ortak.k.hedef.deger = 'https://baska.example';
      return tamam(id, a);
    });
    ortak.k = k;
    try {
      expect((await k.uygula()).kart).toMatchObject({ durum: 'uygulaniyor', bekleyenMakbuz: true });
      expect(k.muaf).toHaveBeenCalledTimes(1);
      await expect(k.u.makbuzAl({ oneriId: k.id })).rejects.toMatchObject({ kod: 'crm_erisim_yok' });
      expect(kalemAnahtari('on:1:abc', 0)).toBe('on:1:abc:001');
    } finally {
      k.db.kapat();
    }
  });
});
