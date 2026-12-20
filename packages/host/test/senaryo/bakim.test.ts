import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ONERI_SEMALARI, type Metod, type OneriGirdisi } from '@ofis/contracts';
import { expect, it, vi } from 'vitest';
import { FetchSarmal } from '../../src/ag/fetchSarmal.js';
import { bakimKur } from '../../src/baslat/bakim.js';
import { IpcHatasi, IpcSunucusu } from '../../src/ipc/sunucu.js';
import type { IstekBaglami } from '../../src/ipc/tipler.js';
import { KesitIstemcisi } from '../../src/musteri/istemci.js';
import { musteriMetotlariKaydet } from '../../src/musteri/rpc.js';
import { MusteriServisi } from '../../src/musteri/servis.js';
import { oneriMetotlariKaydet } from '../../src/oneri/rpc.js';
import { OneriUygulayici } from '../../src/oneri/uygula.js';
import { ShowcaseBellekAnahtarlari } from '../../src/showcase/anahtar.js';
import { DefterYazmaIstemcisi } from '../../src/showcase/defterYazma.js';
import { BakimAlacagiIstegiSemasi, BolIstegiSemasi, OdendiIstegiSemasi } from '../../src/showcase/odemeYazmaSemasi.js';
import { bakimKesiti, gunAni, HEDEF, KALAN, ODEME } from '../bakim/ortak.js';
import { dbKur, H2, M1, servisKur } from '../oneri/ortak.js';

const BAGLAM: IstekBaglami = {
  rol: 'ui', baglantiNo: 1, runId: null, olayGonder: () => 'gonderildi', kapaninca: () => undefined,
  yanittanSonra: () => undefined, cerceveGonder: () => true,
};
const MAKBUZ = '99999999-9999-4999-8999-999999999999';

it.each([false, true])('bakım RPC akışı, ilk makbuz belirsiz: %s', async (belirsiz) => {
  const db = dbKur();
  const sunucu = new IpcSunucusu({ soketYolu: join(tmpdir(), 'bakim-rpc.sock'), hostVersion: 'test' });
  const kayit = vi.spyOn(sunucu, 'metotKaydet');
  const kesit = bakimKesiti();
  const h = kesit.services.find((s) => s.id === H2);
  if (h === undefined) throw new Error('Bakım fixture satırı eksik');
  let simdi = gunAni('2027-01-04');
  const saat = () => simdi;
  const yazimlar: { yol: string; govde: string }[] = [];
  const makbuzlar = new Map<string, unknown>();
  let nesil = 0;
  const fetchFn = vi.fn<typeof fetch>(async (url, init) => {
    const yol = new URL(String(url)).pathname;
    const authorization = new Headers(init?.headers).get('authorization');
    if (init?.method === 'GET') {
      expect(authorization).toBe('Bearer test-ledger-read');
      return Response.json({ ...kesit, snapshot_at: new Date(saat()).toISOString(), content_hash: String(nesil).padStart(64, '0') });
    }
    expect(init?.method).toBe('POST');
    expect(authorization).toBe('Bearer test-ledger-write');
    const govde = String(init?.body);
    yazimlar.push({ yol, govde });
    const g: unknown = JSON.parse(govde);
    const zarf = (mutation_key: string, result: unknown) => ({
      replay: false, mutation_key, receipt_id: MAKBUZ, created_at: new Date(saat()).toISOString(), result, request_id: kesit.request_id,
    });
    if (yol === `/api/office/v1/ledger/services/${H2}/maintenance-periods`) {
      const i = BakimAlacagiIstegiSemasi.parse(g);
      if (makbuzlar.has(govde)) return Response.json(makbuzlar.get(govde), { status: 200 });
      expect(i).toMatchObject({ expected_revision: 2, period_end: '2028-01-05', amount_minor: 1500050 });
      const service = { id: H2, revision: 3, period_start: '2027-01-05', period_end: i.period_end, amount_minor: i.amount_minor };
      const payment = { id: ODEME, revision: 1, period_start: service.period_start, period_end: service.period_end,
        amount_minor: i.amount_minor, currency: 'TRY', due_date: service.period_start };
      const sonuc = zarf(i.mutation_key, { service, payment, period_index: 3, advanced: true });
      makbuzlar.set(govde, { ...sonuc, replay: true });
      Object.assign(h, service);
      kesit.payments.push({ ...payment, customer_id: M1, service_id: H2, description: 'Sentetik bakım',
        status: 'bekliyor', paid_date: null, created_at: null, kind: 'bakim', split_from_id: null, collection_ref: null });
      kesit.counts.payments += 1;
      nesil += 1;
      return belirsiz ? Response.json({ code: 'db_unavailable' }, { status: 503 }) : Response.json(sonuc, { status: 201 });
    }
    const o = kesit.payments.find((s) => s.id === ODEME);
    if (o?.kind !== 'bakim') throw new Error('Senaryo ödemesi eksik');
    if (yol === `/api/office/v1/ledger/payments/${ODEME}/split`) {
      const i = BolIstegiSemasi.parse(g);
      expect(i.expected_revision).toBe(o.revision);
      const total_minor = o.amount_minor ?? 0;
      const payment = { id: o.id, revision: 2, amount_minor: i.first_amount_minor };
      const remainder = { id: KALAN, revision: 1, amount_minor: total_minor - i.first_amount_minor };
      kesit.payments.push({ ...o, ...remainder, split_from_id: o.id });
      Object.assign(o, payment);
      kesit.counts.payments += 1;
      nesil += 1;
      return Response.json(zarf(i.mutation_key, { payment, remainder, total_minor, currency: o.currency }), { status: 201 });
    }
    if (yol === `/api/office/v1/ledger/payments/${ODEME}/paid`) {
      const i = OdendiIstegiSemasi.parse(g);
      expect(i.expected_revision).toBe(o.revision);
      const payment = { id: o.id, revision: i.expected_revision + 1, status: 'odendi' as const, paid_date: i.paid_date,
        collection_ref: i.collection_ref, amount_minor: o.amount_minor, currency: o.currency };
      Object.assign(o, payment);
      nesil += 1;
      return Response.json(zarf(i.mutation_key, { payment }), { status: 201 });
    }
    throw new Error('Beklenmeyen HTTP yolu');
  });
  const ag = new FetchSarmal({ showcaseUrl: HEDEF, fetchFn });
  const anahtarlar = new ShowcaseBellekAnahtarlari({ 'ofis.showcase.defter': 'test-ledger-read', 'ofis.showcase.defterYazma': 'test-ledger-write' });
  const musteri = new MusteriServisi({ db, istemci: new KesitIstemcisi({ ag, anahtarlar, saat }), saat });
  const oneri = servisKur(db);
  const bakim = bakimKur(sunucu, musteri, oneri.servis, saat);
  const uygulayici = new OneriUygulayici({
    db, servis: oneri.servis, defter: new DefterYazmaIstemcisi({ ag, anahtarlar }), saat, bakim: () => bakim.servis,
    bag: { ekle: () => { throw new Error('Beklenmeyen bağ işlemi'); } },
    esitle: () => { void musteri.esitle(); }, yansimaHedefi: () => musteri.depo.durum().hedef, configOzeti: (s) => s,
  });
  musteriMetotlariKaydet(sunucu, musteri);
  oneriMetotlariKaydet(sunucu, oneri.servis, uygulayici);
  const durdur = bakim.tikBaslat();
  try {
    const cagir = async (method: Metod, params: unknown = {}) => {
      const t = kayit.mock.calls.find(([ad]) => ad === method);
      if (t?.[2]?.sonuc === undefined) throw new Error('RPC sözleşmesi eksik');
      expect(t[2].roller).toEqual(['ui']);
      try {
        return { ok: true as const, result: t[2].sonuc.sema.parse(await t[1](params, BAGLAM)) };
      } catch (e) {
        if (!(e instanceof IpcHatasi)) throw e;
        return { ok: false as const, hata: { kod: e.kod } };
      }
    };
    const sonuc = async (method: Metod, params?: unknown): Promise<unknown> => {
      const r = await cagir(method, params);
      if (!r.ok) throw new Error(`${method}: ${r.hata.kod}`);
      return r.result;
    };
    const onayHazirla = async (oneriId: number, girdi: OneriGirdisi) => {
      const p = ONERI_SEMALARI['oneri.onizle'].sonuc.parse(await sonuc('oneri.onizle', { oneriId, girdi }));
      expect(p.onayId).not.toBeNull();
      expect(p.hash).not.toBeNull();
      return { oneriId, onayId: p.onayId, hash: p.hash };
    };
    const liste = async () => ONERI_SEMALARI['oneri.liste'].sonuc.parse(await sonuc('oneri.liste')).kartlar;
    expect(await cagir('bakim.tara')).toMatchObject({ ok: false, hata: { kod: 'yansima_eski' } });
    await sonuc('musteri.esitle');
    expect(await sonuc('bakim.tara')).toEqual({ acilanAdet: 0, kapananAdet: 0, taramaGunu: '2027-01-04' });
    const taslak = (await liste()).find((k) => k.tur === 'yenileme_taslagi');
    if (taslak === undefined) throw new Error('Taslak eksik');
    expect(await cagir('oneri.reddet', { oneriId: taslak.id })).toMatchObject({ ok: false, hata: { kod: 'reddedilemez' } });
    expect(await cagir('oneri.onizle', { oneriId: taslak.id, girdi: { eylem: 'showcase_bakim_alacagi', tutar: 0 } }))
      .toMatchObject({ ok: false, hata: { kod: 'girdi_gecersiz' } });
    const onay = await onayHazirla(taslak.id, { eylem: 'showcase_bakim_alacagi', tutar: 1500050 });
    expect(await cagir('oneri.uygula', { oneriId: taslak.id })).toMatchObject({ ok: false, hata: { kod: 'onizleme_bayat' } });
    expect(yazimlar).toEqual([]);
    const ilk = await sonuc('oneri.uygula', onay);
    expect(ilk).toMatchObject({ kart: { durum: belirsiz ? 'uygulaniyor' : 'uygulandi', bekleyenMakbuz: belirsiz } });
    await sonuc('musteri.esitle');
    if (belirsiz) {
      expect(await sonuc('oneri.makbuzAl', { oneriId: taslak.id })).toMatchObject({ kart: { durum: 'uygulandi' } });
      expect(yazimlar[0]).toEqual(yazimlar[1]);
    }
    expect(kesit.payments).toHaveLength(1);
    expect(kesit.payments[0]?.status).toBe('bekliyor');
    await sonuc('musteri.esitle');
    let tahsilat = (await liste()).find((k) => k.tur === 'tahsilat');
    if (tahsilat === undefined) throw new Error('Tahsilat kartı eksik');
    if (belirsiz) {
      await sonuc('oneri.uygula', await onayHazirla(tahsilat.id, { eylem: 'showcase_bol', ilkKurus: 500050 }));
      await sonuc('musteri.esitle');
      const kartlar = await liste();
      expect(kartlar.filter((k) => k.tur === 'tahsilat')).toHaveLength(2);
      const ozgun = kartlar.find((k) => k.veri.tur === 'tahsilat' && k.veri.odemeId === ODEME);
      if (ozgun === undefined) throw new Error('Özgün parça kartı eksik');
      tahsilat = ozgun;
      expect(kesit.payments.map((o) => o.status)).toEqual(['bekliyor', 'bekliyor']);
      expect(kesit.payments.reduce((a, o) => a + (o.amount_minor ?? 0), 0)).toBe(1500050);
    }
    const tahsilatOnayi = await onayHazirla(tahsilat.id, { eylem: 'showcase_odendi', tarih: '2027-01-04', dekont: 'EFT-2027-0001' });
    expect(kesit.payments[0]?.status).toBe('bekliyor');
    await sonuc('oneri.uygula', tahsilatOnayi);
    simdi = gunAni('2027-01-05');
    await sonuc('musteri.esitle');
    expect(kesit.payments[0]).toMatchObject({ status: 'odendi', paid_date: '2027-01-04', collection_ref: 'EFT-2027-0001' });
    expect(await liste()).toHaveLength(belirsiz ? 1 : 0);
    expect(await sonuc('bakim.durum')).toMatchObject({ musteriler: expect.arrayContaining([{ musteriId: M1, rozet: 'tamam' }]) });
    expect(await sonuc('bakim.serit', { musteriId: M1 })).toMatchObject({
      baslangicAy: '2026-11', aylar: 12, odemeler: [{ odemeId: ODEME, tarih: '2027-01-04' }],
    });
    sunucu.kayitModu.ayarla(true);
    expect(await sonuc('bakim.durum')).toMatchObject({ gizli: true, musteriler: [], hizmetler: [] });
    expect(await sonuc('bakim.serit', { musteriId: M1 })).toMatchObject({ gizli: true, odemeler: [], bakim: null });
    expect(await cagir('bakim.tara')).toMatchObject({ ok: false, hata: { kod: 'kayit_modu' } });
  } finally {
    await durdur();
    await sunucu.kapat();
    db.kapat();
  }
});
