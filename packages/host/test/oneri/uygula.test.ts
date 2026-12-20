import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/db.js';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { MusteriBagServisi } from '../../src/musteri/bagServis.js';
import { OneriHatasi } from '../../src/oneri/servis.js';
import { OneriUygulayici } from '../../src/oneri/uygula.js';
import type { DefterSonuc, DefterYazmaIstemcisi } from '../../src/showcase/defterYazma.js';
import { bekciKur, gunAni } from '../bakim/ortak.js';
import { AN, anlik, dbKur, H1, H2, hizmetEkle, M1, musteriEkle, servisKur, sicil, type ServisKurulumu } from './ortak.js';

const HEDEF = 'https://showcase.example';
const ALAN = 'ornek.com';
const aday = { alan: ALAN, fqdnler: [ALAN], kaynaklar: ['elle' as const], kurumIdler: [], kayitBitisGun: null };
const ESKI = sicil('tamam', '2027-03-01T00:00:00Z');
const YENI = sicil('tamam', '2028-03-01T00:00:00Z');
const MAKBUZ = {
  replay: false, mutation_key: 'x', receipt_id: '99999999-9999-4999-8999-999999999999', created_at: '2026-11-25T09:00:01.000Z',
  request_id: '77777777-7777-4777-8777-777777777777', result: {},
};

async function kod(p: Promise<unknown> | (() => unknown)): Promise<string> {
  try {
    await (typeof p === 'function' ? p() : p);
  } catch (hata) {
    if (hata instanceof IpcHatasi || hata instanceof OneriHatasi) return hata.kod;
    throw hata;
  }
  return 'basarili';
}

let db: Db;
let k: ServisKurulumu;
beforeEach(() => {
  db = dbKur();
  musteriEkle(db, M1);
  hizmetEkle(db, { id: H1, musteri: M1, tanimlayici: ALAN });
  k = servisKur(db);
});
afterEach(() => { db.kapat(); });

function kur(yanitlar: DefterSonuc<unknown>[] = [{ ok: true, veri: MAKBUZ }], ayar = { ozet: 'cfg-1' as string | null, yansima: HEDEF as string | null }) {
  const sonraki = async <T>(): Promise<DefterSonuc<T>> => (yanitlar.shift() ?? { ok: true, veri: MAKBUZ }) as DefterSonuc<T>;
  const bitis = vi.fn<DefterYazmaIstemcisi['bitis']>(() => sonraki());
  const hizmetGuncelle = vi.fn<DefterYazmaIstemcisi['hizmetGuncelle']>(() => sonraki());
  const esitle = vi.fn();
  const bag = new MusteriBagServisi({ db, musteriVar: () => true, saat: () => AN });
  const u = new OneriUygulayici({ db, servis: k.servis, defter: { hedef: () => HEDEF, bitis, hizmetGuncelle }, bag, esitle, saat: () => AN,
    yansimaHedefi: () => ayar.yansima, configOzeti: () => ayar.ozet });
  k.servis.kesifGozlemi(aday, anlik(ESKI, ESKI), anlik(YENI, YENI));
  const id = k.servis.liste().kartlar[0]?.id ?? 0;
  return { u, bitis, hizmetGuncelle, esitle, bag, id };
}

const onayDurumu = (id: string | null): string | undefined =>
  db.get<{ status: string }>('SELECT status FROM approval WHERE id = ?', id ?? '')?.status;

describe('Onay kutusu uygulaması', () => {
  it('onaysız Showcase yazımı yok', async () => {
    const { u, bitis, id } = kur();
    expect(await kod(u.uygula({ oneriId: id }))).toBe('onizleme_bayat');
    const o = u.onizle({ oneriId: id });
    expect(await kod(u.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: 'A'.repeat(43) }))).toBe('onizleme_bayat');
    db.run("UPDATE approval SET status = 'ret' WHERE id = ?", o.onayId);
    expect(await kod(u.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' }))).toBe('onay_gecersiz');
    expect(bitis).not.toHaveBeenCalled();
  });

  it('önizleme onay açar; onaylı uygulama tek POST, makbuzla uygulandı ve eşitleme', async () => {
    const { u, bitis, esitle, id } = kur();
    const o = u.onizle({ oneriId: id });
    expect(o).toMatchObject({ beklenenRevizyon: 2, degisiklik: { eylem: 'showcase_bitis', hizmetId: H1,
      alanlar: [{ alan: 'period_end', onceki: '2027-03-01', yeni: '2028-03-01' }] } });
    const onay = db.get<{ summary: string; input_json: string; kind: string; action_type: string }>(
      'SELECT summary, input_json, kind, action_type FROM approval WHERE id = ?', o.onayId ?? '');
    expect(onay).toMatchObject({ kind: 'dis_eylem', action_type: 'db.canli' });
    expect(`${onay?.summary} ${onay?.input_json}`).not.toContain(ALAN);
    const { kart } = await u.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' });
    expect(kart).toMatchObject({ durum: 'uygulandi', bekleyenMakbuz: false });
    expect(onayDurumu(o.onayId)).toBe('izin');
    expect(bitis).toHaveBeenCalledTimes(1);
    expect(bitis.mock.calls[0]).toEqual([H1, {
      mutation_key: `on:${id}:${(o.hash ?? '').slice(0, 24)}`, expected_revision: 2, period_end: '2028-03-01',
      expiry_source: 'rdap', verified_at: new Date(AN).toISOString(),
    }, expect.any(Function)]);
    expect(esitle).toHaveBeenCalledTimes(1);
  });

  it('bayat önizleme: yerel revizyon değişti ya da sunucu 409 revizyon döndü → kart açık, onay düşer', async () => {
    const { u, bitis, id } = kur([{ ok: false, kod: 'revision_conflict', httpDurum: 409, belirsiz: false, erisimYok: false }]);
    const o1 = u.onizle({ oneriId: id });
    db.run('UPDATE hizmet_yansima SET revizyon = 3 WHERE id = ?', H1);
    expect(await kod(u.uygula({ oneriId: id, onayId: o1.onayId ?? '', hash: o1.hash ?? '' }))).toBe('onizleme_bayat');
    expect(bitis).not.toHaveBeenCalled();
    expect(onayDurumu(o1.onayId)).toBe('expired');
    const o2 = u.onizle({ oneriId: id });
    expect(o2.beklenenRevizyon).toBe(3);
    expect(await kod(u.uygula({ oneriId: id, onayId: o2.onayId ?? '', hash: o2.hash ?? '' }))).toBe('onizleme_bayat');
    expect(k.servis.kart(id)).toMatchObject({ durum: 'acik', bekleyenMakbuz: false, hata: 'onizleme_bayat' });
  });

  it('belirsiz sonuç: makbuz bekler, ret yok; aynı anahtar ve gövdeyle makbuz alınır', async () => {
    const { u, bitis, id } = kur([{ ok: false, kod: 'ag_hatasi', belirsiz: true, erisimYok: true }, { ok: true, veri: MAKBUZ }]);
    const o = u.onizle({ oneriId: id });
    const { kart } = await u.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' });
    expect(kart).toMatchObject({ durum: 'uygulaniyor', bekleyenMakbuz: true, hata: 'ag_hatasi' });
    expect(await kod(() => k.servis.reddet({ oneriId: id }))).toBe('makbuz_bekliyor');
    expect(await kod(u.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' }))).toBe('makbuz_bekliyor');
    expect((await u.makbuzAl({ oneriId: id })).kart).toMatchObject({ durum: 'uygulandi', bekleyenMakbuz: false });
    expect(bitis.mock.calls[1]?.[1]).toEqual(bitis.mock.calls[0]?.[1]);
  });

  it('kesin ret kartı hata durumuna alır', async () => {
    const { u, id } = kur([{ ok: false, kod: 'expiry_confirm_not_allowed', httpDurum: 422, belirsiz: false, erisimYok: false }]);
    const o = u.onizle({ oneriId: id });
    expect((await u.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' })).kart)
      .toMatchObject({ durum: 'hata', hata: 'expiry_confirm_not_allowed', bekleyenMakbuz: false });
  });

  it('yerel bağ ve bilgi kartı onaysız uygulanır', async () => {
    const { u, bag } = kur();
    k.servis.depo.ekle({
      dedupeKey: `bag:${M1}:fqdn:ortak.com`, musteriId: M1, hizmetId: null, varlik: 'ortak.com', kanitOzeti: 'x',
      veri: { tur: 'bag_onerisi', sinyal: 'paylasilan_ip', eylem: 'yerel_bag', bagTuru: 'fqdn', deger: 'ortak.com', fqdn: 'ortak.com' },
    }, AN);
    const bagKarti = k.servis.liste({ tur: 'bag_onerisi' }).kartlar[0];
    expect(u.onizle({ oneriId: bagKarti?.id ?? 0 })).toMatchObject({ onayId: null, hash: null });
    expect((await u.uygula({ oneriId: bagKarti?.id ?? 0 })).kart.durum).toBe('uygulandi');
    expect(bag.depo.hepsi()).toMatchObject([{ musteri_id: M1, tur: 'fqdn', deger: 'ortak.com', durum: 'onayli', kaynak: 'oneri' }]);
  });

  it('yansıma başka hedeften ya da yapılandırma özeti değiştiyse yazım yok', async () => {
    const ayar = { ozet: 'cfg-1' as string | null, yansima: 'https://eski.example' as string | null };
    const { u, bitis, id } = kur(undefined, ayar);
    expect(await kod(() => u.onizle({ oneriId: id }))).toBe('onizleme_bayat');
    ayar.yansima = HEDEF;
    const o = u.onizle({ oneriId: id });
    ayar.ozet = 'cfg-2';
    expect(await kod(u.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' }))).toBe('onizleme_bayat');
    expect(onayDurumu(o.onayId)).toBe('expired');
    expect(bitis).not.toHaveBeenCalled();
  });

  it('eşzamanlı makbuz istekleri tek POST paylaşır; kart uygulandı kalır', async () => {
    let birak: (() => void) | undefined;
    const { u, bitis, id } = kur([{ ok: false, kod: 'ag_hatasi', belirsiz: true, erisimYok: true }]);
    const o = u.onizle({ oneriId: id });
    await u.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' });
    bitis.mockImplementation(async () => { await new Promise<void>((coz) => { birak = coz; }); return { ok: true, veri: MAKBUZ } as DefterSonuc<never>; });
    const a = u.makbuzAl({ oneriId: id });
    const b = u.makbuzAl({ oneriId: id });
    await vi.waitFor(() => { expect(birak).toBeDefined(); });
    birak?.();
    await Promise.all([a, b]);
    expect(bitis).toHaveBeenCalledTimes(2);
    expect(k.servis.kart(id)).toMatchObject({ durum: 'uygulandi', bekleyenMakbuz: false });
  });

  it('alan adının eşleştiği hizmet değişince önizleme düşer; yeni hizmet için kart açılır', async () => {
    const { u, bitis, id } = kur();
    const o = u.onizle({ oneriId: id });
    db.run('UPDATE hizmet_yansima SET tanimlayici = NULL WHERE id = ?', H1);
    hizmetEkle(db, { id: H2, musteri: M1, tanimlayici: ALAN, bitis: '2027-03-01' });
    expect(await kod(u.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' }))).toBe('onizleme_bayat');
    expect(bitis).not.toHaveBeenCalled();
    k.servis.kesifGozlemi(aday, anlik(YENI, YENI), anlik(YENI, YENI));
    expect(k.servis.kart(id).durum).toBe('gecersiz');
    const acik = k.servis.liste().kartlar.filter((x) => x.tur === 'kesif_farki');
    expect(acik.map((x) => x.hizmetId)).toEqual([H2]);
  });
});

it('bakım ertelemesi müşteri revizyonu ve onay ister, bitince aynı ihlal kartı döner', async () => {
  const k = bekciKur('2026-11-25');
  try {
    k.db.run('UPDATE hizmet_yansima SET kok_tarih = NULL WHERE id = ?', H2);
    k.bakim.tara();
    const kart = k.oneri.servis.liste().kartlar[0];
    if (kart === undefined) throw new Error('Kök kartı eksik');
    const changeset = vi.fn<DefterYazmaIstemcisi['changeset']>(async (g) => ({
      ok: true, veri: {
        mutation_key: g.mutation_key, replay: false, receipt_id: '99999999-9999-4999-8999-999999999999',
        created_at: new Date(k.durum.simdi).toISOString(), request_id: '77777777-7777-4777-8777-777777777777',
        result: { customer: { id: M1, revision: 4, created: false }, services: [] },
      },
    }));
    const u = new OneriUygulayici({
      db: k.db, servis: k.oneri.servis, bakim: () => k.bakim, esitle: () => undefined,
      defter: { hedef: () => HEDEF, bitis: vi.fn(), hizmetGuncelle: vi.fn(), changeset },
      bag: { ekle: vi.fn() }, yansimaHedefi: () => HEDEF, configOzeti: (h) => h, saat: () => k.durum.simdi,
    });
    const girdi = { eylem: 'showcase_erteleme', bitis: '2026-11-26', gerekce: 'Görüşme beklenecek' } as const;
    const p = u.onizle({ oneriId: kart.id, girdi });
    if (p.onayId === null || p.hash === null) throw new Error('Onay eksik');
    expect(p.beklenenRevizyon).toBe(3);
    expect(changeset).not.toHaveBeenCalled();
    expect(() => k.oneri.servis.reddet({ oneriId: kart.id })).toThrow(expect.objectContaining({ kod: 'reddedilemez' }));
    k.durum.guncel = false;
    await expect(u.uygula({ oneriId: kart.id, onayId: p.onayId, hash: p.hash })).rejects.toMatchObject({ kod: 'yansima_eski' });
    k.durum.guncel = true;
    await expect(u.uygula({ oneriId: kart.id, onayId: p.onayId, hash: p.hash })).resolves.toMatchObject({ kart: { durum: 'uygulandi' } });
    expect(changeset.mock.calls[0]?.[0]).toMatchObject({ customer: { id: M1, expected_revision: 3,
      set: { annual_fee_deferral: { until: '2026-11-26', reason: 'Görüşme beklenecek' } } }, services: [] });
    k.db.run("UPDATE musteri_yansima SET ucret_erteleme_bitis = '2026-11-26', revizyon = 4 WHERE id = ?", M1);
    k.durum.simdi = gunAni('2026-11-26');
    expect(k.bakim.tara().acilanAdet).toBe(0);
    expect(k.oneri.servis.liste().kartlar).toEqual([]);
    k.durum.simdi = gunAni('2026-11-27');
    expect(k.bakim.tara().acilanAdet).toBe(1);
    expect(k.oneri.servis.kart(kart.id)).toMatchObject({ durum: 'acik', veri: { kod: 'kok_eksik' } });
  } finally {
    k.db.kapat();
  }
});
