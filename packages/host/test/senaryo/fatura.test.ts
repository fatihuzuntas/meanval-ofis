import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FATURA_SEMALARI, ONERI_SEMALARI, type Metod, type OneriDegisiklik, type OneriGirdisi, type OneriKarti,
} from '@ofis/contracts';
import { expect, it, vi } from 'vitest';
import { FetchSarmal } from '../../src/ag/fetchSarmal.js';
import { faturaKur } from '../../src/baslat/fatura.js';
import { IpcHatasi, IpcSunucusu } from '../../src/ipc/sunucu.js';
import type { IstekBaglami } from '../../src/ipc/tipler.js';
import { KesitIstemcisi } from '../../src/musteri/istemci.js';
import { musteriMetotlariKaydet } from '../../src/musteri/rpc.js';
import { MusteriServisi } from '../../src/musteri/servis.js';
import { oneriMetotlariKaydet } from '../../src/oneri/rpc.js';
import { OneriUygulayici } from '../../src/oneri/uygula.js';
import { ShowcaseBellekAnahtarlari } from '../../src/showcase/anahtar.js';
import { DefterYazmaIstemcisi } from '../../src/showcase/defterYazma.js';
import type { ShowcaseKesitV4Odemesi } from '../../src/showcase/kesitSemasi.js';
import {
  FaturaKesildiIstegiSemasi, FaturaMuafIstegiSemasi, FaturaTaslakIstegiSemasi,
} from '../../src/showcase/faturaYazmaSemasi.js';
import { faturaKesiti, gunAni, HEDEF, M1, O } from '../fatura/ortak.js';
import { dbKur, H2, servisKur } from '../oneri/ortak.js';

const BAGLAM: IstekBaglami = {
  rol: 'ui', baglantiNo: 1, runId: null, olayGonder: () => 'gonderildi', kapaninca: () => undefined,
  yanittanSonra: () => undefined, cerceveGonder: () => true,
};
const MAKBUZ = '99999999-9999-4999-8999-999999999999';
const BAKIM_ALACAGI = 'f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1';
const IS_ALACAGI = 'f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2';
const YENI_FATURA = 'f9f9f9f9-f9f9-4f9f-8f9f-f9f9f9f9f9f9';

it('fatura akışı: bakım alacağı kart açar, iki alacaklı taslak, numara çakışması, belirsiz kesildi, fatura gerekmez', async () => {
  const db = dbKur();
  const sunucu = new IpcSunucusu({ soketYolu: join(tmpdir(), 'fatura-rpc.sock'), hostVersion: 'test' });
  const kayit = vi.spyOn(sunucu, 'metotKaydet');
  const kesit = faturaKesiti();
  const odemeler = kesit.payments as ShowcaseKesitV4Odemesi[];
  const faturalar = kesit.invoices ?? [];
  const temel = odemeler.find((o) => o.id === O.ara);
  if (temel === undefined) throw new Error('Fixture alacağı eksik');
  const alacak = (id: string, ek: Partial<typeof temel>) => ({
    ...temel, id, status: 'bekliyor' as const, paid_date: null, revision: 1, invoice_id: null,
    invoice_exempt_reason: null, invoice_exempt_at: null, ...ek,
  });
  odemeler.push(alacak(IS_ALACAGI, { description: 'Ek geliştirme', due_date: '2026-12-10', amount_minor: 250000 }));
  kesit.counts.payments += 1;
  const simdi = gunAni('2026-11-25');
  const saat = () => simdi;
  let nesil = 0;
  let kesildiBelirsiz = true;
  const yazimlar: string[] = [];
  const makbuzlar = new Map<string, unknown>();
  const fetchFn = vi.fn<typeof fetch>(async (url, init) => {
    const yol = new URL(String(url)).pathname;
    if (init?.method === 'GET') {
      return Response.json({ ...kesit, snapshot_at: new Date(saat()).toISOString(), content_hash: String(nesil).padStart(64, '0') });
    }
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer test-ledger-write');
    const govde = String(init?.body);
    yazimlar.push(yol);
    if (makbuzlar.has(govde)) return Response.json(makbuzlar.get(govde), { status: 200 });
    const g: unknown = JSON.parse(govde);
    const zarf = (mutation_key: string, result: unknown) => ({
      replay: false, mutation_key, receipt_id: MAKBUZ, created_at: new Date(saat()).toISOString(), result, request_id: kesit.request_id,
    });
    const yanit = (mk: string, result: unknown) => {
      const z = zarf(mk, result);
      makbuzlar.set(govde, { ...z, replay: true });
      nesil += 1;
      return z;
    };
    if (yol === '/api/office/v1/ledger/invoices') {
      const i = FaturaTaslakIstegiSemasi.parse(g);
      const bagli = i.payments.map((p) => {
        const o = odemeler.find((x) => x.id === p.id);
        if (o?.revision !== p.expected_revision) throw new Error('Revizyon uyuşmadı');
        Object.assign(o, { invoice_id: YENI_FATURA, revision: p.expected_revision + 1 });
        return { id: p.id, revision: o.revision };
      });
      expect(i.total_minor).toBe(1500050 + 250000);
      const f = { id: YENI_FATURA, customer_id: i.customer_id, type: i.type, status: 'taslak' as const, invoice_no: null,
        invoice_date: null, ettn: null, currency: i.currency, total_minor: i.total_minor, vat_rate_bp: null, vat_amount_minor: null,
        note: i.note, revision: 1, cancelled_at: null, cancel_reason: null, created_at: new Date(saat()).toISOString(),
        updated_at: new Date(saat()).toISOString() };
      faturalar.push(f);
      kesit.counts.invoices = faturalar.length;
      const { id, revision, status, type, currency, total_minor, customer_id } = f;
      return Response.json(yanit(i.mutation_key, { invoice: { id, revision, status, type, currency, total_minor, customer_id },
        payments: bagli }), { status: 201 });
    }
    if (yol === `/api/office/v1/ledger/invoices/${YENI_FATURA}/issue`) {
      const i = FaturaKesildiIstegiSemasi.parse(g);
      if (faturalar.some((f) => f.invoice_no === i.invoice_no && f.type === i.type && f.status !== 'iptal')) {
        return Response.json({ code: 'invoice_no_conflict', request_id: kesit.request_id, details: { invoice_id: 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2' } }, { status: 409 });
      }
      const f = faturalar.find((x) => x.id === YENI_FATURA);
      if (f?.revision !== i.expected_revision) throw new Error('Revizyon uyuşmadı');
      Object.assign(f, { status: 'kesildi', invoice_no: i.invoice_no, invoice_date: i.invoice_date, ettn: i.ettn, type: i.type,
        vat_rate_bp: i.vat_rate_bp, vat_amount_minor: i.vat_amount_minor, revision: f.revision + 1 });
      const sonuc = yanit(i.mutation_key, { invoice: { id: f.id, revision: f.revision, status: 'kesildi', type: f.type,
        invoice_no: i.invoice_no, invoice_date: i.invoice_date, ettn: i.ettn, currency: f.currency, total_minor: f.total_minor,
        vat_rate_bp: i.vat_rate_bp, vat_amount_minor: i.vat_amount_minor } });
      if (kesildiBelirsiz) {
        kesildiBelirsiz = false;
        return Response.json({ code: 'db_unavailable' }, { status: 503 });
      }
      return Response.json(sonuc, { status: 201 });
    }
    if (yol === `/api/office/v1/ledger/payments/${O.pesinat}/invoice-exempt`) {
      const i = FaturaMuafIstegiSemasi.parse(g);
      const o = odemeler.find((x) => x.id === O.pesinat);
      if (o === undefined || o.revision !== i.expected_revision || !i.exempt) throw new Error('Beklenmeyen muafiyet');
      Object.assign(o, { invoice_exempt_reason: i.reason, invoice_exempt_at: new Date(saat()).toISOString(), revision: o.revision + 1 });
      return Response.json(yanit(i.mutation_key, { payment: { id: o.id, revision: o.revision, invoice_exempt: true } }), { status: 201 });
    }
    throw new Error('Beklenmeyen HTTP yolu');
  });
  const ag = new FetchSarmal({ showcaseUrl: HEDEF, fetchFn });
  const anahtarlar = new ShowcaseBellekAnahtarlari({ 'ofis.showcase.defter': 'test-ledger-read', 'ofis.showcase.defterYazma': 'test-ledger-write' });
  const musteri = new MusteriServisi({ db, istemci: new KesitIstemcisi({ ag, anahtarlar, saat }), saat });
  const oneri = servisKur(db);
  const fatura = faturaKur(sunucu, musteri, oneri.servis, saat);
  // Senaryo göç 024 öncesi davranışı izler: varsayılan `gerekli`.
  fatura.servis.depo.varsayilanYaz('gerekli', saat());
  const uygulayici = new OneriUygulayici({
    db, servis: oneri.servis, defter: new DefterYazmaIstemcisi({ ag, anahtarlar }), saat, fatura: () => fatura.servis,
    bag: { ekle: () => { throw new Error('Beklenmeyen bağ işlemi'); } },
    esitle: () => { void musteri.esitle(); }, yansimaHedefi: () => musteri.depo.durum().hedef, configOzeti: (s) => s,
  });
  musteriMetotlariKaydet(sunucu, musteri);
  oneriMetotlariKaydet(sunucu, oneri.servis, uygulayici);
  const durdur = fatura.tikBaslat();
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
    const son: { degisiklik: OneriDegisiklik | null } = { degisiklik: null };
    const onayHazirla = async (oneriId: number, girdi: OneriGirdisi) => {
      const p = ONERI_SEMALARI['oneri.onizle'].sonuc.parse(await sonuc('oneri.onizle', { oneriId, girdi }));
      son.degisiklik = p.degisiklik;
      return { oneriId, onayId: p.onayId, hash: p.hash };
    };
    const kartlar = async () => ONERI_SEMALARI['oneri.liste'].sonuc.parse(await sonuc('oneri.liste')).kartlar;
    const kart = async (bul: (k: OneriKarti) => boolean) => {
      const k = (await kartlar()).find(bul);
      if (k === undefined) throw new Error('Kart eksik');
      return k;
    };
    const kuyruk = async () => FATURA_SEMALARI['fatura.kuyruk'].sonuc.parse(await sonuc('fatura.kuyruk', {}));
    const satir = async (odemeId: string) => (await kuyruk()).satirlar.find((s) => s.odemeId === odemeId);

    expect(await kuyruk()).toMatchObject({ hazir: false, satirlar: [] });
    expect(await cagir('fatura.kartAc', { odemeId: O.pesinat })).toMatchObject({ ok: false, hata: { kod: 'yansima_eski' } });
    await sonuc('musteri.esitle');
    expect((await kartlar()).map((k) => k.tur).sort()).toEqual(['fatura_kesim', 'fatura_taslagi']);

    // Showcase'te bakım alacağı açıldı: sonraki eşitlemede fatura taslağı kartı kendiliğinden doğar.
    odemeler.push(alacak(BAKIM_ALACAGI, { service_id: H2, kind: 'bakim', description: 'Yıllık bakım', due_date: '2026-12-05', amount_minor: 1500050 }));
    kesit.counts.payments += 1;
    nesil += 1;
    await sonuc('musteri.esitle');
    const taslak = await kart((k) => k.veri.tur === 'fatura_taslagi' && k.veri.odemeId === BAKIM_ALACAGI);
    expect(taslak.veri).toMatchObject({ birlesebilir: expect.arrayContaining([expect.objectContaining({ odemeId: IS_ALACAGI })]) });
    expect(await cagir('oneri.reddet', { oneriId: taslak.id })).toMatchObject({ ok: false, hata: { kod: 'reddedilemez' } });
    const taslakOnayi = await onayHazirla(taslak.id, { eylem: 'showcase_fatura_taslak', belgeTuru: 'e_arsiv', ekOdemeIdleri: [IS_ALACAGI], not: null });
    expect(son.degisiklik?.alanlar).toContainEqual({ alan: 'total_minor', onceki: null, yeni: '1750050' });
    expect(await sonuc('oneri.uygula', taslakOnayi)).toMatchObject({ kart: { durum: 'uygulandi' } });
    await sonuc('musteri.esitle');
    expect(await satir(BAKIM_ALACAGI)).toMatchObject({ sinif: 'bekliyor', fatura: { id: YENI_FATURA, durum: 'taslak' } });

    // Aynı numara: kesin ret, kart açık kalır (yeniden önizlenebilir).
    const kesim = await kart((k) => k.veri.tur === 'fatura_kesim' && k.veri.faturaId === YENI_FATURA);
    const kesildi = (belgeNo: string): OneriGirdisi => ({
      eylem: 'showcase_fatura_kesildi', belgeTuru: 'e_arsiv', belgeNo, tarih: '2026-11-25',
      ettn: '0f1e2d3c-4b5a-4697-8a8b-9c0d1e2f3a4b', kdvOraniBp: 2000, kdvKurus: 350010,
    });
    expect(await sonuc('oneri.uygula', await onayHazirla(kesim.id, kesildi('GIB2026000000001'))))
      .toMatchObject({ kart: { durum: 'acik', hata: 'invoice_no_conflict' } });
    expect(await cagir('oneri.onizle', { oneriId: kesim.id, girdi: { ...kesildi('gib-1'), belgeNo: 'gib-1' } }))
      .toMatchObject({ ok: false, hata: { kod: 'girdi_gecersiz' } });
    // İlk yanıt belirsiz (503): kart makbuz bekler, aynı anahtarla yeniden sorulur.
    expect(await sonuc('oneri.uygula', await onayHazirla(kesim.id, kesildi('GIB2026000000124'))))
      .toMatchObject({ kart: { durum: 'uygulaniyor', bekleyenMakbuz: true } });
    expect(await sonuc('oneri.makbuzAl', { oneriId: kesim.id })).toMatchObject({ kart: { durum: 'uygulandi' } });
    await sonuc('musteri.esitle');
    expect(await satir(BAKIM_ALACAGI)).toMatchObject({
      sinif: 'kesildi_odenmedi', fatura: { durum: 'kesildi', belgeNo: 'GIB2026000000124', belgeTarihi: '2026-11-25' },
    });
    expect(await satir(IS_ALACAGI)).toMatchObject({ sinif: 'kesildi_odenmedi' });

    // Fatura gerekmez: geçmiş ödeme kendiliğinden kart açmaz, kuyruktan elle açılır.
    expect(await satir(O.pesinat)).toMatchObject({ sinif: 'odendi_kesilmedi' });
    const { oneriId } = FATURA_SEMALARI['fatura.kartAc'].sonuc.parse(await sonuc('fatura.kartAc', { odemeId: O.pesinat }));
    expect(await cagir('fatura.kartAc', { odemeId: O.hosting })).toMatchObject({ ok: false, hata: { kod: 'fatura_uygun_degil' } });
    await sonuc('oneri.uygula', await onayHazirla(oneriId, { eylem: 'showcase_fatura_gerekmez', gerekce: 'Peşinat; fatura işin sonunda' }));
    await sonuc('musteri.esitle');
    expect(await satir(O.pesinat)).toMatchObject({ sinif: 'fatura_gerekmez', muafGerekce: 'Peşinat; fatura işin sonunda' });
    expect(yazimlar.filter((y) => y.endsWith('/issue'))).toHaveLength(3);
    expect((await kuyruk()).ozet.find((s) => s.sinif === 'kesildi_odenmedi')?.adet).toBe(3);

    sunucu.kayitModu.ayarla(true);
    expect(await sonuc('fatura.kuyruk', {})).toMatchObject({ gizli: true, satirlar: [], ozet: [] });
    expect(await cagir('fatura.kartAc', { odemeId: O.pesinat })).toMatchObject({ ok: false, hata: { kod: 'kayit_modu' } });
    expect(M1).toBe(kesit.customers[0]?.id);
  } finally {
    await durdur();
    await sunucu.kapat();
    db.kapat();
  }
});
