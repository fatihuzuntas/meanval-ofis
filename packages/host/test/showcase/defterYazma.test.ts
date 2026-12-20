import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { FetchSarmal } from '../../src/ag/fetchSarmal.js';
import { SHOWCASE_DEFTER_YAZMA_ANAHTARI } from '../../src/showcase/anahtar.js';
import { DefterYazmaIstemcisi } from '../../src/showcase/defterYazma.js';
import {
  BitisIstegiSemasi, ChangesetIstegiSemasi, HizmetEkleIstegiSemasi, HizmetGuncelleIstegiSemasi,
  type BitisIstegi, type ChangesetIstegi,
} from '../../src/showcase/defterYazmaSemasi.js';

import { BakimAlacagiIstegiSemasi, BakimAlacagiMakbuzuSemasi, BolIstegiSemasi, BolMakbuzuSemasi,
  OdemeSilIstegiSemasi, OdemeSilMakbuzuSemasi, OdendiIstegiSemasi, OdendiMakbuzuSemasi } from '../../src/showcase/odemeYazmaSemasi.js';
import { ChangesetMakbuzuSemasi } from '../../src/showcase/defterYazmaSemasi.js';
import { DefterHatasiSemasi } from '../../src/showcase/defterYazmaSemasi.js';

const HEDEF = 'https://showcase.example';
const TOKEN = 'defter-yazma-token-gizli-123';
const HIZMET = '33333333-3333-4333-8333-333333333333';
const oku = (ad: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/ledger-yazma/${ad}`, import.meta.url), 'utf8')) as unknown;

function kur(yanitlar: Response[], token: string | null = TOKEN) {
  const fetchFn = vi.fn<typeof fetch>();
  for (const y of yanitlar) fetchFn.mockResolvedValueOnce(y);
  const okuAnahtar = vi.fn((ad: string) => (ad === SHOWCASE_DEFTER_YAZMA_ANAHTARI ? token : 'yanlis'));
  const istemci = new DefterYazmaIstemcisi({ ag: new FetchSarmal({ showcaseUrl: HEDEF, fetchFn }), anahtarlar: { oku: okuAnahtar } });
  return { istemci, fetchFn, okuAnahtar };
}

describe('Showcase defter yazma istemcisi', () => {
  it('ortak istek fixture\'ları şemadan geçer', () => {
    expect(ChangesetIstegiSemasi.safeParse(oku('changeset-istek.json')).success).toBe(true);
    expect(HizmetEkleIstegiSemasi.safeParse(oku('service-create-istek.json')).success).toBe(true);
    expect(HizmetGuncelleIstegiSemasi.safeParse(oku('service-update-istek.json')).success).toBe(true);
    expect(BitisIstegiSemasi.safeParse(oku('expiry-istek.json')).success).toBe(true);
    expect(HizmetGuncelleIstegiSemasi.safeParse({ mutation_key: 'kisa', expected_revision: 1, set: { payer: 'biz' } }).success).toBe(false);
    expect(HizmetGuncelleIstegiSemasi.safeParse({ mutation_key: 'ornek:bos:01', expected_revision: 1, set: {} }).success).toBe(false);
  });

  it('bitiş teyidi: yalnız defter yazma token\'ı, POST ve makbuz eşleşmesi', async () => {
    const { istemci, fetchFn, okuAnahtar } = kur([Response.json(oku('expiry-yanit-201.json'), { status: 201 })]);
    const sonuc = await istemci.bitis(HIZMET, oku('expiry-istek.json') as BitisIstegi, () => true);
    expect(sonuc).toMatchObject({ ok: true, veri: { result: { changed: true, period_end: '2028-03-01' } } });
    expect(okuAnahtar.mock.calls).toEqual([[SHOWCASE_DEFTER_YAZMA_ANAHTARI]]);
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe(`${HEDEF}/api/office/v1/ledger/services/${HIZMET}/expiry`);
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
    expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(String(init?.body))).toEqual(oku('expiry-istek.json'));
  });

  it('changeset ilk yazım ve tekrar makbuzu kabul edilir', async () => {
    const g = oku('changeset-istek.json') as ChangesetIstegi;
    const { istemci } = kur([
      Response.json(oku('changeset-yanit-201.json'), { status: 201 }),
      Response.json(oku('changeset-yanit-200-tekrar.json'), { status: 200 }),
    ]);
    await expect(istemci.changeset(g, () => true)).resolves.toMatchObject({ ok: true, veri: { replay: false } });
    await expect(istemci.changeset(g, () => true)).resolves.toMatchObject({ ok: true, veri: { replay: true } });
  });

  it('başka isteğin makbuzu belirsiz sayılır', async () => {
    const g = { ...(oku('expiry-istek.json') as BitisIstegi), period_end: '2029-03-01' };
    const { istemci } = kur([Response.json(oku('expiry-yanit-201.json'), { status: 201 })]);
    await expect(istemci.bitis(HIZMET, g, () => true)).resolves.toMatchObject({ ok: false, kod: 'gecersiz_makbuz', belirsiz: true });
  });

  it.each([
    ['409 revizyon', 409, 'hata-409-revision.json', 'revision_conflict', false],
    ['409 gövde çakışması', 409, 'hata-409-payload.json', 'mutation_payload_conflict', false],
    ['422 sahiplik', 422, 'hata-422-ownership.json', 'ownership_invalid', false],
  ] as const)('%s kesin ret, ayrıntı dizge', async (_ad, durum, dosya, kod, belirsiz) => {
    const { istemci } = kur([Response.json(oku(dosya), { status: durum })]);
    const sonuc = await istemci.bitis(HIZMET, oku('expiry-istek.json') as BitisIstegi, () => true);
    expect(sonuc).toMatchObject({ ok: false, kod, httpDurum: durum, belirsiz, erisimYok: false });
    if (kod === 'revision_conflict' && !sonuc.ok) expect(sonuc.ayrinti).toMatchObject({ current_revision: '4' });
  });

  it('5xx ve ağ hatası belirsiz; token hata gövdesine yansımaz', async () => {
    const { istemci } = kur([Response.json({ code: 'db_unavailable', message: TOKEN }, { status: 503 })]);
    const sonuc = await istemci.bitis(HIZMET, oku('expiry-istek.json') as BitisIstegi, () => true);
    expect(sonuc).toMatchObject({ ok: false, kod: 'db_unavailable', belirsiz: true, erisimYok: true });
    expect(JSON.stringify(sonuc)).not.toContain(TOKEN);
    const ag = kur([]);
    ag.fetchFn.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(ag.istemci.bitis(HIZMET, oku('expiry-istek.json') as BitisIstegi, () => true))
      .resolves.toMatchObject({ ok: false, belirsiz: true });
  });

  it('token yoksa, önizleme bayatsa ya da gövde geçersizse ağa çıkılmaz', async () => {
    const yok = kur([], null);
    await expect(yok.istemci.bitis(HIZMET, oku('expiry-istek.json') as BitisIstegi, () => true))
      .resolves.toMatchObject({ ok: false, kod: 'crm_anahtar_yok', belirsiz: false });
    const bayat = kur([]);
    await expect(bayat.istemci.bitis(HIZMET, oku('expiry-istek.json') as BitisIstegi, () => false))
      .resolves.toMatchObject({ ok: false, kod: 'onizleme_bayat', belirsiz: false });
    await expect(bayat.istemci.bitis('ID-BUYUK', oku('expiry-istek.json') as BitisIstegi, () => true))
      .resolves.toMatchObject({ ok: false, kod: 'gecersiz_istek' });
    expect(yok.fetchFn).not.toHaveBeenCalled();
    expect(bayat.fetchFn).not.toHaveBeenCalled();
  });

  it('istek doğrulaması Showcase ile birebir: slug, kısmi kaynak/an, sayısal TLD, büyük harf', () => {
    const c = oku('changeset-istek.json') as ChangesetIstegi;
    const yeni = (slug: string) => ({ ...c, customer: { mode: 'new', slug, name: 'Ad', company: null, relationship: 'dogrudan' } });
    expect(ChangesetIstegiSemasi.safeParse(yeni('ornek-firma')).success).toBe(true);
    for (const slug of ['ornek--firma', 'ornek-', '-ornek']) expect(ChangesetIstegiSemasi.safeParse(yeni(slug)).success).toBe(false);
    const guncelle = (set: Record<string, unknown>) => HizmetGuncelleIstegiSemasi.safeParse({ mutation_key: 'ornek:guncelle:1', expected_revision: 1, set });
    expect(guncelle({ expiry_source: null, expiry_verified_at: '2026-11-25T09:00:00.000Z' }).success).toBe(false);
    expect(guncelle({ type: 'alan_adi', identifier: 'ornek.123' }).success).toBe(false);
    expect(guncelle({ identifier: 'çÇ.test' }).success).toBe(false);
    expect(guncelle({ type: 'alan_adi', identifier: 'ornek.test' }).success).toBe(true);
  });

  it('201 ile replay:true ya da 200 ile replay:false belirsiz; güncelleme satırında anahtar null olmalı', async () => {
    const g = oku('changeset-istek.json') as ChangesetIstegi;
    const { istemci } = kur([
      Response.json(oku('changeset-yanit-200-tekrar.json'), { status: 201 }),
      Response.json(oku('changeset-yanit-201.json'), { status: 200 }),
    ]);
    await expect(istemci.changeset(g, () => true)).resolves.toMatchObject({ ok: false, kod: 'gecersiz_yanit', belirsiz: true });
    await expect(istemci.changeset(g, () => true)).resolves.toMatchObject({ ok: false, kod: 'gecersiz_yanit', belirsiz: true });
  });

  it('64 KiB üstü gövde ağa çıkmadan reddedilir', async () => {
    const { istemci, fetchFn } = kur([]);
    const c = oku('changeset-istek.json') as ChangesetIstegi;
    const cok = { ...c, services: Array.from({ length: 50 }, (_, i) => ({
      op: 'update' as const, id: HIZMET, expected_revision: 1, set: { notes: 'ğ'.repeat(2000), label: `x${i}` },
    })) };
    await expect(istemci.changeset(cok, () => true)).resolves.toMatchObject({ ok: false, kod: 'gecersiz_istek' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('hata ayrıntısı yalnız izinli kod, alan ve biçimle geçer; sır anahtarda ya da kodda olsa da sızmaz', async () => {
    const id = '44444444-4444-4444-8444-444444444444';
    const { istemci } = kur([
      Response.json({ code: 'revision_conflict', details: { entity: 'service', id, current_revision: '4', [TOKEN]: 'x', not: TOKEN } }, { status: 409 }),
      Response.json({ code: `bilinmeyen_${TOKEN.replace(/-/g, '_')}`, details: { id } }, { status: 409 }),
      Response.json({ code: 'slug_conflict', details: { existing_customer_id: `${TOKEN}` } }, { status: 409 }),
    ]);
    const g = oku('service-update-istek.json') as { mutation_key: string; expected_revision: number; set: { label: string } };
    const s1 = await istemci.hizmetGuncelle(HIZMET, g, () => true);
    expect(s1).toMatchObject({ ok: false, kod: 'revision_conflict', ayrinti: { entity: 'service', id, current_revision: '4' } });
    expect(Object.keys((s1 as { ayrinti?: object }).ayrinti ?? {})).toHaveLength(3);
    const s2 = await istemci.hizmetGuncelle(HIZMET, g, () => true);
    expect(s2).toMatchObject({ ok: false, kod: 'crm_http_hatasi' });
    expect(s2).not.toHaveProperty('ayrinti');
    const s3 = await istemci.hizmetGuncelle(HIZMET, g, () => true);
    expect(s3).toMatchObject({ ok: false, kod: 'slug_conflict' });
    expect(JSON.stringify([s1, s2, s3])).not.toContain(TOKEN);
  });
});

const BAKIM = '44444444-4444-4444-8444-444444444444';
const ODEME = '66666666-6666-4666-8666-666666666666';

describe('SÖZLEŞME-Y', () => {
  it('üç POST yolu ve ortak 201 makbuzları; erteleme changeset gövdesi', async () => {
    const { istemci, fetchFn } = kur(['maintenance-period', 'paid', 'split'].map((ad) =>
      Response.json(oku(`${ad}-yanit-201.json`), { status: 201 })));
    const tamam = () => true;
    expect(await istemci.bakimAlacagiAc(BAKIM, BakimAlacagiIstegiSemasi.parse(oku('maintenance-period-istek.json')), tamam)).toEqual({
      ok: true, veri: BakimAlacagiMakbuzuSemasi.parse(oku('maintenance-period-yanit-201.json')),
    });
    expect(await istemci.odendi(ODEME, OdendiIstegiSemasi.parse(oku('paid-istek.json')), tamam)).toEqual({
      ok: true, veri: OdendiMakbuzuSemasi.parse(oku('paid-yanit-201.json')),
    });
    expect(await istemci.bol(ODEME, BolIstegiSemasi.parse(oku('split-istek.json')), tamam)).toEqual({
      ok: true, veri: BolMakbuzuSemasi.parse(oku('split-yanit-201.json')),
    });
    expect(fetchFn.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
      `/api/office/v1/ledger/services/${BAKIM}/maintenance-periods`,
      `/api/office/v1/ledger/payments/${ODEME}/paid`, `/api/office/v1/ledger/payments/${ODEME}/split`,
    ]);
    const g = ChangesetIstegiSemasi.parse(oku('changeset-erteleme-istek.json'));
    expect(g).toMatchObject({ customer: { set: { annual_fee_deferral: { until: expect.any(String) } } }, services: [] });
    expect(ChangesetIstegiSemasi.safeParse({ ...g, customer: { ...g.customer, set: {} } }).success).toBe(false);
    expect(ChangesetIstegiSemasi.safeParse({ ...g, customer: { ...g.customer, set: { annual_fee_deferral: null } } }).success).toBe(true);
  });

  it('v3 hata ayrıntıları, tekrar makbuzu ve bozuk parça toplamı', async () => {
    const bol = BolMakbuzuSemasi.parse(oku('split-yanit-201.json'));
    const req = BolIstegiSemasi.parse(oku('split-istek.json'));
    const { istemci } = kur([
      Response.json(oku('hata-409-maintenance-period.json'), { status: 409 }),
      Response.json(oku('hata-409-payment-not-open.json'), { status: 409 }),
      Response.json(oku('hata-422-period-not-on-anchor.json'), { status: 422 }),
      Response.json({ code: 'revision_conflict', details: { entity: 'payment', id: ODEME, current_revision: '4' } }, { status: 409 }),
      Response.json({ ...bol, replay: true }, { status: 200 }),
      Response.json({ ...bol, result: { ...bol.result, total_minor: bol.result.total_minor + 1 } }, { status: 201 }),
    ]);
    const tamam = () => true;
    const bakim = BakimAlacagiIstegiSemasi.parse(oku('maintenance-period-istek.json'));
    expect(await istemci.bakimAlacagiAc(BAKIM, bakim, tamam)).toMatchObject({
      ok: false, kod: 'maintenance_period_exists', ayrinti: { payment_id: expect.any(String) }, belirsiz: false,
    });
    expect(await istemci.odendi(ODEME, OdendiIstegiSemasi.parse(oku('paid-istek.json')), tamam))
      .toMatchObject({ ok: false, kod: 'payment_not_open', belirsiz: false });
    expect(await istemci.bakimAlacagiAc(BAKIM, bakim, tamam)).toMatchObject({ ok: false, kod: 'period_not_on_anchor', belirsiz: false });
    expect(await istemci.bol(ODEME, req, tamam)).toMatchObject({ ok: false, ayrinti: { entity: 'payment', current_revision: '4' } });
    expect(await istemci.bol(ODEME, req, tamam)).toMatchObject({ ok: true, veri: { replay: true } });
    expect(await istemci.bol(ODEME, req, tamam)).toMatchObject({ ok: false, kod: 'gecersiz_makbuz', belirsiz: true });
  });
});

// Ortak fixture (kesit v6): 200 $ alacak 5.000 TL kur 50 ile kısmi → f…01 100 $ ödendi, f…02 100 $ kalan; kalan
// sonra 5.063 TL kur 50,6286 ile tam kapanır.
const PARCA = 'f0000000-0000-4000-8000-000000000001';
const KALAN = 'f0000000-0000-4000-8000-000000000002';
type Ham = { result: Record<string, unknown> };

describe('SÖZLEŞME-Y v6 TL tahsilat', () => {
  it('ortak fixture\'lar geçer; karşılık uyuşmazlığı, TRY dışı tahsilat ve sınır dışı kur reddedilir', () => {
    for (const ad of ['paid-settlement-istek.json', 'paid-settlement-kismi-istek.json']) {
      expect(OdendiIstegiSemasi.safeParse(oku(ad)).success, ad).toBe(true);
    }
    for (const ad of ['paid-settlement-yanit-201.json', 'paid-settlement-kismi-yanit-201.json', 'paid-yanit-201.json']) {
      expect(OdendiMakbuzuSemasi.safeParse(oku(ad)).success, ad).toBe(true);
    }
    expect(DefterHatasiSemasi.safeParse(oku('hata-422-settlement-mismatch.json')).success).toBe(true);
    const g = OdendiIstegiSemasi.parse(oku('paid-settlement-istek.json'));
    const t = g.settlement;
    if (t === undefined) throw new Error('tahsilat yok');
    for (const bozuk of [{ covered_minor: t.covered_minor + 1 }, { currency: 'USD' }, { fx_rate_e4: 9999 }, { fx_source: 'tcmb' },
      { mode: 'fazla' }]) {
      expect(OdendiIstegiSemasi.safeParse({ ...g, settlement: { ...t, ...bozuk } }).success).toBe(false);
    }
  });

  it('tam ve kısmi: yol, gövde ve yankı; kısmi kalan ayrı satır', async () => {
    const { istemci, fetchFn } = kur([
      Response.json(oku('paid-settlement-kismi-yanit-201.json'), { status: 201 }),
      Response.json(oku('paid-settlement-yanit-201.json'), { status: 201 }),
    ]);
    const kismi = OdendiIstegiSemasi.parse(oku('paid-settlement-kismi-istek.json'));
    expect(await istemci.odendi(PARCA, kismi, () => true)).toMatchObject({
      ok: true, veri: { result: { payment: { id: PARCA, amount_minor: 10000 }, remainder: { id: KALAN, amount_minor: 10000 } } },
    });
    const tam = OdendiIstegiSemasi.parse(oku('paid-settlement-istek.json'));
    expect(await istemci.odendi(KALAN, tam, () => true)).toMatchObject({
      ok: true, veri: { result: { payment: { id: KALAN }, settlement: { mode: 'tam', fx_rate_e4: 506286 }, remainder: null } },
    });
    expect(fetchFn.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
      `/api/office/v1/ledger/payments/${PARCA}/paid`, `/api/office/v1/ledger/payments/${KALAN}/paid`,
    ]);
    expect(JSON.parse(String(fetchFn.mock.calls[1]?.[1]?.body))).toEqual(oku('paid-settlement-istek.json'));
  });

  it.each([
    ['tam\'da kalan satır', 'paid-settlement-istek.json', KALAN, 'paid-settlement-yanit-201.json',
      (m: Ham) => { m.result['remainder'] = { id: PARCA, revision: 1, amount_minor: 1 }; }],
    ['kısmi\'de kalan yok', 'paid-settlement-kismi-istek.json', PARCA, 'paid-settlement-kismi-yanit-201.json',
      (m: Ham) => { m.result['remainder'] = null; }],
    ['farklı yankı', 'paid-settlement-istek.json', KALAN, 'paid-settlement-yanit-201.json',
      (m: Ham) => { m.result['settlement'] = { ...(m.result['settlement'] as object), fx_source: 'elle' }; }],
    ['tahsilatsız istekte yankı', 'paid-istek.json', ODEME, 'paid-yanit-201.json',
      (m: Ham) => { m.result['settlement'] = (oku('paid-settlement-yanit-201.json') as Ham).result['settlement']; }],
  ] as const)('makbuzda %s belirsiz sayılır', async (_ad, istek, id, yanit, boz) => {
    const m = oku(yanit) as Ham;
    boz(m);
    const { istemci } = kur([Response.json(m, { status: 201 })]);
    expect(await istemci.odendi(id, OdendiIstegiSemasi.parse(oku(istek)), () => true))
      .toMatchObject({ ok: false, kod: 'gecersiz_makbuz', belirsiz: true });
  });

  it('dört yeni hata kodu kesin ret; bozuk karşılık ağa çıkmaz', async () => {
    const kodlar = ['settlement_mismatch', 'settlement_same_currency', 'settlement_out_of_range', 'fx_date_out_of_range'];
    const { istemci, fetchFn } = kur([
      Response.json(oku('hata-422-settlement-mismatch.json'), { status: 422 }),
      ...kodlar.slice(1).map((code) => Response.json({ code }, { status: 422 })),
    ]);
    const g = OdendiIstegiSemasi.parse(oku('paid-settlement-istek.json'));
    for (const kod of kodlar) {
      expect(await istemci.odendi(KALAN, g, () => true)).toMatchObject({ ok: false, kod, httpDurum: 422, belirsiz: false });
    }
    const t = g.settlement;
    if (t === undefined) throw new Error('tahsilat yok');
    expect(await istemci.odendi(KALAN, { ...g, settlement: { ...t, covered_minor: 1 } }, () => true)).toMatchObject({ kod: 'gecersiz_istek' });
    expect(fetchFn).toHaveBeenCalledTimes(kodlar.length);
  });
});

const SILINEN = '66666666-6666-4666-8666-666666666666';

describe('Müşteri durumu ve açık alacak silme', () => {
  it('durum changeset\'i ve pasif uyarılı makbuz geçer; bilinmeyen durum ve uyarı reddedilir', () => {
    const g = oku('changeset-durum-istek.json') as ChangesetIstegi;
    expect(ChangesetIstegiSemasi.safeParse(g).success).toBe(true);
    const c = g.customer;
    if (c.mode !== 'existing') throw new Error('mevcut değil');
    expect(ChangesetIstegiSemasi.safeParse({ ...g, customer: { ...c, set: { status: 'arsiv' } } }).success).toBe(false);
    const m = oku('changeset-yanit-201.json') as Ham;
    expect(ChangesetMakbuzuSemasi.safeParse({ ...m, result: { ...m.result, warnings: ['open_payments_remain'] } }).success).toBe(true);
    expect(ChangesetMakbuzuSemasi.safeParse({ ...m, result: { ...m.result, warnings: [] } }).success).toBe(false);
    expect(ChangesetMakbuzuSemasi.safeParse({ ...m, result: { ...m.result, warnings: ['baska'] } }).success).toBe(false);
  });

  it('silme: fixture\'lar geçer, kısa sebep ve fazla alan reddedilir', () => {
    const g = OdemeSilIstegiSemasi.parse(oku('payment-delete-istek.json'));
    expect(OdemeSilMakbuzuSemasi.safeParse(oku('payment-delete-yanit-201.json')).success).toBe(true);
    expect(DefterHatasiSemasi.safeParse(oku('hata-409-payment-has-splits.json')).success).toBe(true);
    for (const bozuk of [{ reason: '  a ' }, { reason: 'x'.repeat(501) }, { status: 'iptal' }]) {
      expect(OdemeSilIstegiSemasi.safeParse({ ...g, ...bozuk }).success).toBe(false);
    }
  });

  it('silme: yol, gövde, yankı; başka alacak ya da sebep belirsiz', async () => {
    const baska = oku('payment-delete-yanit-201.json') as Ham;
    baska.result['reason'] = 'Başka bir sebep';
    const { istemci, fetchFn } = kur([
      Response.json(oku('payment-delete-yanit-201.json'), { status: 201 }),
      Response.json(baska, { status: 201 }),
    ]);
    const g = OdemeSilIstegiSemasi.parse(oku('payment-delete-istek.json'));
    expect(await istemci.odemeSil(SILINEN, g, () => true)).toMatchObject({
      ok: true, veri: { result: { payment: { id: SILINEN, deleted: true, previous_status: 'bekliyor' } } },
    });
    expect(fetchFn.mock.calls[0]?.[0]).toBe(`${HEDEF}/api/office/v1/ledger/payments/${SILINEN}/delete`);
    expect(JSON.parse(String(fetchFn.mock.calls[0]?.[1]?.body))).toEqual(oku('payment-delete-istek.json'));
    expect(await istemci.odemeSil(SILINEN, g, () => true)).toMatchObject({ ok: false, kod: 'gecersiz_makbuz', belirsiz: true });
  });

  it('silme hataları kesin ret; parça ve teklif bağı ayrıntısı süzülür', async () => {
    const { istemci } = kur([
      Response.json(oku('hata-409-payment-has-splits.json'), { status: 409 }),
      Response.json({ code: 'payment_proposal_linked', details: { payment_id: SILINEN, proposal_id: 'gizli metin' } }, { status: 409 }),
      Response.json({ code: 'payment_not_open' }, { status: 409 }),
    ]);
    const g = OdemeSilIstegiSemasi.parse(oku('payment-delete-istek.json'));
    expect(await istemci.odemeSil(SILINEN, g, () => true)).toMatchObject({
      ok: false, kod: 'payment_has_splits', belirsiz: false, ayrinti: { split_id: '88888888-8888-4888-8888-888888888888' },
    });
    expect(await istemci.odemeSil(SILINEN, g, () => true)).toEqual(expect.objectContaining({
      kod: 'payment_proposal_linked', ayrinti: { payment_id: SILINEN },
    }));
    expect(await istemci.odemeSil(SILINEN, g, () => true)).toMatchObject({ kod: 'payment_not_open', httpDurum: 409 });
  });
});
