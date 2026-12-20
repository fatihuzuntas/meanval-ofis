// Eksikler düzeltme kartının onay kutusundan uygulanması: tek changeset, revizyon çakışması kartı yeniden açar,
// kesin ret kartı hata koduyla açık bırakır, yeni müşteri kartı revizyon hedefi olmadan gider.
import { MusteriEksikKartAcParamsSemasi } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/db.js';
import { EksikKartServisi } from '../../src/eksik/kartAc.js';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { MusteriBagServisi } from '../../src/musteri/bagServis.js';
import { revizyonHedefleri, type HazirIstek } from '../../src/oneri/istekler.js';
import { OneriUygulayici } from '../../src/oneri/uygula.js';
import type { DefterSonuc, DefterYazmaIstemcisi } from '../../src/showcase/defterYazma.js';
import { ChangesetIstegiSemasi } from '../../src/showcase/defterYazmaSemasi.js';
import { AN, dbKur, H1, hizmetEkle, M1, musteriEkle, servisKur, type ServisKurulumu } from './ortak.js';

const HEDEF = 'https://showcase.example';
const MAKBUZ = {
  replay: false, mutation_key: 'x', receipt_id: '99999999-9999-4999-8999-999999999999', created_at: '2026-11-25T09:00:01.000Z',
  request_id: '77777777-7777-4777-8777-777777777777', result: {},
};
const ret = (kod: string, httpDurum = 409): DefterSonuc<unknown> => ({ ok: false, kod, httpDurum, belirsiz: false, erisimYok: false });

let db: Db;
let k: ServisKurulumu;
beforeEach(() => {
  db = dbKur();
  musteriEkle(db, M1);
  hizmetEkle(db, { id: H1, musteri: M1, odeyen: 'bilinmiyor', hesapSahibi: 'bilinmiyor', yansitma: 'dogrulanacak' });
  k = servisKur(db);
});
afterEach(() => { db.kapat(); });

async function kod(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (hata) {
    if (hata instanceof IpcHatasi) return hata.kod;
    throw hata;
  }
  return 'basarili';
}

function kur(params: unknown, yanitlar: DefterSonuc<unknown>[] = []) {
  const changeset = vi.fn<NonNullable<DefterYazmaIstemcisi['changeset']>>(
    async () => (yanitlar.shift() ?? { ok: true, veri: MAKBUZ }) as never,
  );
  const esitle = vi.fn();
  const bag = new MusteriBagServisi({ db, musteriVar: () => true, saat: () => AN });
  const u = new OneriUygulayici({
    db, servis: k.servis, bag, esitle, saat: () => AN, yansimaHedefi: () => HEDEF, configOzeti: () => 'cfg-1',
    defter: { hedef: () => HEDEF, bitis: vi.fn(), hizmetGuncelle: vi.fn(), changeset },
  });
  const { oneriId } = new EksikKartServisi(db, k.servis, () => AN).kartAc(MusteriEksikKartAcParamsSemasi.parse(params));
  return { u, changeset, esitle, id: oneriId };
}

const MEVCUT = {
  musteri: { mod: 'mevcut', musteriId: M1, iliski: 'dogrudan' },
  guncellemeler: [{ hizmetId: H1, set: { odeyen: 'biz', hesapSahibi: 'biz', yansitma: 'ayri' } }], yeniHizmetler: [],
};

describe('kayıt düzeltme kartı uygulaması', () => {
  it('önizleme onay açar; onaylı uygulama tek changeset, makbuzla uygulandı ve eşitleme', async () => {
    const { u, changeset, esitle, id } = kur(MEVCUT);
    const o = u.onizle({ oneriId: id });
    expect(o.beklenenRevizyon).toBe(1);
    expect(db.get<{ summary: string; kind: string }>('SELECT summary, kind FROM approval WHERE id = ?', o.onayId ?? ''))
      .toEqual({ summary: 'Showcase kayıt düzeltmesi', kind: 'dis_eylem' });
    const { kart } = await u.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' });
    expect(kart).toMatchObject({ durum: 'uygulandi', bekleyenMakbuz: false });
    expect(changeset).toHaveBeenCalledTimes(1);
    const govde = changeset.mock.calls[0]?.[0];
    expect(ChangesetIstegiSemasi.safeParse(govde).success).toBe(true);
    expect(govde).toMatchObject({
      customer: { mode: 'existing', id: M1, expected_revision: 1, set: { relationship: 'dogrudan' } },
      services: [{ op: 'update', id: H1, expected_revision: 2, set: { payer: 'biz', account_owner: 'biz', charge_mode: 'ayri' } }],
    });
    expect(esitle).toHaveBeenCalled();
  });

  it('revizyon hedefleri müşteri ve güncellenen hizmetlerdir; yeni müşteride boş', () => {
    const istek = (customer: object, services: object[]): HazirIstek =>
      ({ tur: 'kayit_changeset', hedef: HEDEF, ozet: 'c', govde: { customer, services } }) as HazirIstek;
    expect(revizyonHedefleri(istek({ mode: 'existing', id: M1, expected_revision: 1 }, [{ op: 'update', id: H1, expected_revision: 2, set: {} }])))
      .toEqual([{ tablo: 'musteri_yansima', id: M1, revizyon: 1 }, { tablo: 'hizmet_yansima', id: H1, revizyon: 2 }]);
    expect(revizyonHedefleri(istek({ mode: 'new', slug: 'a', name: 'A', company: null, relationship: 'dogrudan' }, []))).toEqual([]);
  });

  it('önizlemeden sonra yansıma değiştiyse gönderim yok, önizleme bayat', async () => {
    const { u, changeset, id } = kur(MEVCUT);
    const o = u.onizle({ oneriId: id });
    db.run('UPDATE hizmet_yansima SET revizyon = 3 WHERE id = ?', H1);
    expect(await kod(u.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' }))).toBe('onizleme_bayat');
    expect(changeset).not.toHaveBeenCalled();
    expect(k.servis.kart(id).durum).toBe('acik');
  });

  it('revision_conflict kartı yeniden açar ve eşitler', async () => {
    const { u, esitle, id } = kur(MEVCUT, [ret('revision_conflict')]);
    const o = u.onizle({ oneriId: id });
    expect(await kod(u.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' }))).toBe('onizleme_bayat');
    expect(k.servis.kart(id).durum).toBe('acik');
    expect(esitle).toHaveBeenCalled();
    expect(u.onizle({ oneriId: id }).onayId).not.toBeNull();
  });

  it.each([
    { kod: 'open_payment_exists', httpDurum: 409 }, { kod: 'invalid_request', httpDurum: 400 },
  ])('kesin ret ($kod) kartı hata koduyla açık bırakır, onayı düşürür ve eşitler', async ({ kod: hataKodu, httpDurum }) => {
    const { u, esitle, id } = kur(MEVCUT, [ret(hataKodu, httpDurum)]);
    const o = u.onizle({ oneriId: id });
    const { kart } = await u.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' });
    expect(kart).toMatchObject({ durum: 'acik', hata: hataKodu });
    expect(db.get<{ status: string }>('SELECT status FROM approval WHERE id = ?', o.onayId ?? '')?.status).toBe('expired');
    expect(esitle).toHaveBeenCalled();
    expect(u.onizle({ oneriId: id }).onayId).not.toBeNull();
  });

  it('tutar ve dönem başlangıcı birlikte: kayıtlı istek yeniden önizlemeyle aynı, uygulanır', async () => {
    const { u, changeset, id } = kur({
      musteri: { mod: 'mevcut', musteriId: M1 }, yeniHizmetler: [], guncellemeler: [{ hizmetId: H1, set: {
        odeyen: 'biz', hesapSahibi: 'biz', yansitma: 'ayri', tutarKurus: 150_000, donemBaslangic: '2026-03-01', saglayici: 'Natro',
      } }],
    });
    const o = u.onizle({ oneriId: id });
    const { kart } = await u.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' });
    expect(kart.durum).toBe('uygulandi');
    expect(changeset.mock.calls[0]?.[0]).toMatchObject({
      services: [{ op: 'update', set: { amount_minor: 150_000, period_start: '2026-03-01', provider: 'Natro' } }],
    });
  });

  it('yeni müşteri kartı uygulanır', async () => {
    const { u, changeset, id } = kur({
      musteri: { mod: 'yeni', ad: 'Yeni Firma', sirket: null, slug: 'yeni-firma', iliski: 'dogrudan' }, guncellemeler: [],
      yeniHizmetler: [{
        tur: 'sunucu', etiket: 'VPS', tanimlayici: null, saglayici: 'Hetzner', donemBaslangic: '2026-06-01', donemBitis: '2027-06-01',
        donemYil: 1, tutarKurus: 120_000, paraBirimi: 'EUR', hesapSahibi: 'biz', odeyen: 'biz', yansitma: 'ayri',
      }],
    });
    const o = u.onizle({ oneriId: id });
    expect(o.beklenenRevizyon).toBeNull();
    const { kart } = await u.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' });
    expect(kart.durum).toBe('uygulandi');
    expect(changeset.mock.calls[0]?.[0]).toMatchObject({
      customer: { mode: 'new', slug: 'yeni-firma', name: 'Yeni Firma', company: null, relationship: 'dogrudan' },
      services: [{ op: 'create', key: 'yeni-1', service: { type: 'sunucu', amount_minor: 120_000, currency: 'EUR', is_active: true } }],
    });
  });

  it('kart girdi kabul etmez', () => {
    const { u, id } = kur(MEVCUT);
    expect(() => u.onizle({ oneriId: id, girdi: { eylem: 'showcase_odendi', odemeTarihi: '2026-11-25' } as never })).toThrow(IpcHatasi);
  });
});
