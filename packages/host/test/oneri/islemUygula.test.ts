// Eksikler işlem kartlarının onay, gönderim ve makbuz akışı.
import { MusteriEksikIslemAcParamsSemasi } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FetchSarmal } from '../../src/ag/fetchSarmal.js';
import type { Db } from '../../src/db.js';
import { EksikIslemServisi } from '../../src/eksik/islemKartAc.js';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { MusteriBagServisi } from '../../src/musteri/bagServis.js';
import { kayitIstegiMi, revizyonHedefleri, type HazirIstek, type OneriDefteri } from '../../src/oneri/istekler.js';
import { OneriUygulayici } from '../../src/oneri/uygula.js';
import { DefterYazmaIstemcisi, type DefterSonuc } from '../../src/showcase/defterYazma.js';
import { AN, dbKur, H1, hizmetEkle, M1, musteriEkle, servisKur, type ServisKurulumu } from './ortak.js';

const HEDEF = 'https://showcase.example';
const O1 = '55555555-5555-4555-8555-555555555555';
const T1 = '66666666-6666-4666-8666-666666666666';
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
  hizmetEkle(db, { id: H1, musteri: M1 });
  db.run(`INSERT INTO odeme_yansima(id, musteri_id, hizmet_id, aciklama, durum, vade, para_birimi, tutar_kurus, nesil, cekildi_at,
    revizyon, tur) VALUES (?, ?, ?, 'Yenileme', 'gecikti', '2027-03-01', 'TRY', NULL, 1, 1, 2, 'hizmet')`, O1, M1, H1);
  db.run(`INSERT INTO teklif_yansima(id, musteri_id, baslik, durum, toplam_kurus, para_birimi, gecerlilik, nesil, cekildi_at, revizyon)
    VALUES (?, ?, 'Site', 'gonderildi', NULL, 'TRY', NULL, 1, 1, 3)`, T1, M1);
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
  const sonraki = async () => (yanitlar.shift() ?? { ok: true, veri: MAKBUZ }) as never;
  const odemeSil = vi.fn<NonNullable<DefterYazmaIstemcisi['odemeSil']>>(sonraki);
  const teklifGuncelle = vi.fn<NonNullable<DefterYazmaIstemcisi['teklifGuncelle']>>(sonraki);
  return { ...uygulamaKur(params, { hedef: () => HEDEF, bitis: vi.fn(), hizmetGuncelle: vi.fn(), odemeSil, teklifGuncelle }), odemeSil, teklifGuncelle };
}

function uygulamaKur(params: unknown, defter: OneriDefteri) {
  const esitle = vi.fn();
  const bag = new MusteriBagServisi({ db, musteriVar: () => true, saat: () => AN });
  const u = new OneriUygulayici({
    db, servis: k.servis, bag, esitle, defter, saat: () => AN, yansimaHedefi: () => HEDEF, configOzeti: () => 'cfg-1',
  });
  const { oneriId } = new EksikIslemServisi(db, k.servis, () => AN).islemAc(MusteriEksikIslemAcParamsSemasi.parse(params));
  return { u, esitle, id: oneriId };
}

const SIL = { tur: 'odeme_silme', odemeId: O1, sebep: 'Mükerrer alacak' };
const TEKLIF = { tur: 'teklif_duzeltme', teklifId: T1, set: { toplamKurus: 6_500_000, durum: 'kabul' } };

describe('işlem kartı uygulaması', () => {
  it('alacak silme: önizleme onay açar, tek POST, makbuzla uygulandı ve eşitleme', async () => {
    const { u, odemeSil, esitle, id } = kur(SIL);
    const o = u.onizle({ oneriId: id });
    expect(o).toMatchObject({ beklenenRevizyon: 2, degisiklik: { eylem: 'showcase_odeme_silme', hizmetId: H1 } });
    expect(db.get<{ summary: string; kind: string }>('SELECT summary, kind FROM approval WHERE id = ?', o.onayId ?? ''))
      .toEqual({ summary: 'Showcase açık alacak silme', kind: 'dis_eylem' });
    const { kart } = await u.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' });
    expect(kart).toMatchObject({ durum: 'uygulandi', bekleyenMakbuz: false });
    expect(odemeSil).toHaveBeenCalledTimes(1);
    expect(odemeSil.mock.calls[0]?.[0]).toBe(O1);
    expect(odemeSil.mock.calls[0]?.[1]).toEqual({ mutation_key: `on:${id}:${(o.hash ?? '').slice(0, 24)}`, expected_revision: 2, reason: 'Mükerrer alacak' });
    expect(esitle).toHaveBeenCalled();
    // Aynı işlemde yansıma satırı silinmiş işaretlenir; eşitleme beklenmeden Eksikler'den düşer.
    expect(db.get<{ silindi_at: number | null }>('SELECT silindi_at FROM odeme_yansima WHERE id = ?', O1)?.silindi_at).toBe(AN);
  });

  it('kesin ret alacağı yansımada silmez', async () => {
    const { u, id } = kur(SIL, [ret('payment_has_splits')]);
    const o = u.onizle({ oneriId: id });
    await u.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' });
    expect(db.get<{ silindi_at: number | null }>('SELECT silindi_at FROM odeme_yansima WHERE id = ?', O1)?.silindi_at).toBeNull();
  });

  it('teklif düzeltme: müşteri onayda sabitlenir, gövde yalnız farklı alanlar', async () => {
    const { u, teklifGuncelle, id } = kur(TEKLIF);
    const o = u.onizle({ oneriId: id });
    expect(o.beklenenRevizyon).toBe(3);
    const { kart } = await u.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' });
    expect(kart.durum).toBe('uygulandi');
    const [teklifId, govde, , musteriId] = teklifGuncelle.mock.calls[0] ?? [];
    expect([teklifId, musteriId]).toEqual([T1, M1]);
    expect(govde).toMatchObject({ expected_revision: 3, set: { total_minor: 6_500_000, status: 'kabul' } });
  });

  it('revizyon hedefleri kendi yansıma satırıdır; iki tür de kayıt isteğidir', () => {
    const sil = { tur: 'odeme_sil', hedef: HEDEF, ozet: 'c', odemeId: O1, govde: { expected_revision: 2, reason: 'abc' } } as HazirIstek;
    const teklif = { tur: 'teklif_guncelle', hedef: HEDEF, ozet: 'c', teklifId: T1, musteriId: M1,
      govde: { expected_revision: 3, set: { status: 'red' } } } as HazirIstek;
    expect(revizyonHedefleri(sil)).toEqual([{ tablo: 'odeme_yansima', id: O1, revizyon: 2 }]);
    expect(revizyonHedefleri(teklif)).toEqual([{ tablo: 'teklif_yansima', id: T1, revizyon: 3 }]);
    expect([kayitIstegiMi(sil), kayitIstegiMi(teklif)]).toEqual([true, true]);
  });

  it('önizlemeden sonra alacak ödendiyse gönderim yok, kart açık kalır', async () => {
    const { u, odemeSil, id } = kur(SIL);
    const o = u.onizle({ oneriId: id });
    db.run("UPDATE odeme_yansima SET durum = 'odendi' WHERE id = ?", O1);
    expect(await kod(u.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' }))).toBe('onizleme_bayat');
    expect(odemeSil).not.toHaveBeenCalled();
    expect(k.servis.kart(id).durum).toBe('acik');
  });

  it.each(['payment_has_splits', 'payment_proposal_linked'])('kesin ret (%s) kartı hata koduyla açık bırakır ve eşitler', async (hataKodu) => {
    const { u, esitle, id } = kur(SIL, [ret(hataKodu)]);
    const o = u.onizle({ oneriId: id });
    const { kart } = await u.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' });
    expect(kart).toMatchObject({ durum: 'acik', hata: hataKodu });
    expect(esitle).toHaveBeenCalled();
  });

  it('teklif revizyon çakışması kartı yeniden açar', async () => {
    const { u, id } = kur(TEKLIF, [ret('revision_conflict')]);
    const o = u.onizle({ oneriId: id });
    expect(await kod(u.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' }))).toBe('onizleme_bayat');
    expect(k.servis.kart(id).durum).toBe('acik');
  });

  it('kart girdi kabul etmez', () => {
    const { u, id } = kur(SIL);
    expect(() => u.onizle({ oneriId: id, girdi: { eylem: 'showcase_odendi', odemeTarihi: '2026-11-25' } as never })).toThrow(IpcHatasi);
  });
});

const TAKSIT = {
  tur: 'proje_taksidi', teklifId: T1, toplamKurus: 30_000,
  taksitler: [
    { anahtar: 'pesinat', tutarKurus: 10_000, vade: '2026-12-01', aciklama: 'Peşinat' },
    { anahtar: 'kalan', tutarKurus: 20_000, vade: '2027-01-01', aciklama: null },
  ],
};
const ODENDI = { tur: 'odeme_odendi', odemeId: O1, tarih: '2026-11-25', dekont: 'EFT-123' };

function httpKur(girdi: unknown) {
  const agCagrisi = vi.fn<typeof fetch>();
  const defter = new DefterYazmaIstemcisi({
    ag: new FetchSarmal({ showcaseUrl: HEDEF, fetchFn: agCagrisi }), anahtarlar: { oku: () => 'sahte-yazma-tokeni' },
  });
  const { u, esitle, id } = uygulamaKur(girdi, defter);
  const o = u.onizle({ oneriId: id });
  const onay = { oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' };
  return { agCagrisi, u, esitle, id, o, onay, yazimAnahtari: `on:${id}:${onay.hash.slice(0, 24)}` };
}

describe('proje taksidi ve ödendi kartlarının Showcase yazımı', () => {
  beforeEach(() => {
    db.run("UPDATE teklif_yansima SET durum = 'kabul', tur = 'ana', toplam_kurus = 30000, para_birimi = 'EUR' WHERE id = ?", T1);
    db.run('UPDATE odeme_yansima SET tutar_kurus = 10000 WHERE id = ?', O1);
  });

  it('proje taksidini ana teklif için doğru uç ve gövdeyle gönderir', async () => {
    const { agCagrisi, u, esitle, o, onay, yazimAnahtari } = httpKur(TAKSIT);
    agCagrisi.mockResolvedValueOnce(Response.json({
      ...MAKBUZ, mutation_key: yazimAnahtari, result: {
        customer_id: M1, proposal: { id: T1, revision: 3, status: 'kabul', kind: 'ana', total_minor: 30_000, currency: 'EUR' },
        payments: [
          { key: 'pesinat', id: O1, revision: 1, amount_minor: 10_000, due_date: '2026-12-01' },
          { key: 'kalan', id: H1, revision: 1, amount_minor: 20_000, due_date: '2027-01-01' },
        ],
      },
    }, { status: 201 }));
    expect(o).toMatchObject({ beklenenRevizyon: 3, degisiklik: { eylem: 'showcase_proje_taksidi', hizmetId: null } });
    expect(db.get('SELECT summary FROM approval WHERE id = ?', onay.onayId)).toEqual({ summary: 'Showcase proje taksit planı' });
    await expect(u.uygula(onay)).resolves.toMatchObject({ kart: { durum: 'uygulandi', bekleyenMakbuz: false } });
    expect(agCagrisi).toHaveBeenCalledTimes(1);
    const [url, istek] = agCagrisi.mock.calls[0] ?? [];
    expect(url).toBe(`${HEDEF}/api/office/v1/ledger/proposals/${T1}/installments`);
    expect(istek?.method).toBe('POST');
    expect(JSON.parse(String(istek?.body))).toEqual({
      mutation_key: yazimAnahtari, expected_revision: 3, currency: 'EUR', total_minor: 30_000,
      installments: [
        { key: 'pesinat', amount_minor: 10_000, due_date: '2026-12-01', description: 'Peşinat' },
        { key: 'kalan', amount_minor: 20_000, due_date: '2027-01-01', description: null },
      ],
    });
    expect(esitle).toHaveBeenCalledTimes(1);
  });

  it('proje alacağını doğru uç ve gövdeyle ödendi işaretler', async () => {
    db.run('UPDATE odeme_yansima SET teklif_id = ? WHERE id = ?', T1, O1);
    const { agCagrisi, u, esitle, o, onay, yazimAnahtari } = httpKur(ODENDI);
    agCagrisi.mockResolvedValueOnce(Response.json({
      ...MAKBUZ, mutation_key: yazimAnahtari, result: {
        payment: { id: O1, revision: 3, amount_minor: 10_000, currency: 'TRY', status: 'odendi', paid_date: ODENDI.tarih, collection_ref: 'EFT-123' },
      },
    }, { status: 201 }));
    expect(o).toMatchObject({ beklenenRevizyon: 2, degisiklik: { eylem: 'showcase_odeme_odendi', hizmetId: H1 } });
    expect(db.get('SELECT summary FROM approval WHERE id = ?', onay.onayId)).toEqual({ summary: 'Showcase alacağı ödendi işaretleme' });
    await expect(u.uygula(onay)).resolves.toMatchObject({ kart: { durum: 'uygulandi', bekleyenMakbuz: false } });
    expect(agCagrisi).toHaveBeenCalledTimes(1);
    const [url, istek] = agCagrisi.mock.calls[0] ?? [];
    expect(url).toBe(`${HEDEF}/api/office/v1/ledger/payments/${O1}/paid`);
    expect(istek?.method).toBe('POST');
    expect(JSON.parse(String(istek?.body))).toEqual({
      mutation_key: yazimAnahtari, expected_revision: 2, paid_date: ODENDI.tarih, collection_ref: 'EFT-123',
    });
    expect(esitle).toHaveBeenCalledTimes(1);
  });

  it.each([TAKSIT, ODENDI])('429 yanıtı $tur kartını açık bırakır ve yeni onaya izin verir', async (girdi) => {
    const { agCagrisi, u, id, onay } = httpKur(girdi);
    agCagrisi.mockResolvedValueOnce(Response.json({}, { status: 429 }));
    await expect(u.uygula(onay)).rejects.toMatchObject({
      kod: 'crm_hiz_siniri', message: 'Showcase hız sınırı; biraz sonra yeniden deneyin',
    });
    expect(agCagrisi).toHaveBeenCalledTimes(1);
    expect(k.servis.kart(id)).toMatchObject({ durum: 'acik', hata: 'crm_hiz_siniri', bekleyenMakbuz: false });
    expect(db.get<{ status: string }>('SELECT status FROM approval WHERE id = ?', onay.onayId)?.status).toBe('expired');
    expect(u.onizle({ oneriId: id }).onayId).not.toBe(onay.onayId);
  });

  it('önizlemeden sonra teklife alacak bağlanırsa göndermez', async () => {
    const { agCagrisi, u, id, onay } = httpKur(TAKSIT);
    db.run('UPDATE odeme_yansima SET teklif_id = ? WHERE id = ?', T1, O1);
    expect(await kod(u.uygula(onay))).toBe('onizleme_bayat');
    expect(agCagrisi).not.toHaveBeenCalled();
    expect(k.servis.kart(id).durum).toBe('acik');
  });
});
