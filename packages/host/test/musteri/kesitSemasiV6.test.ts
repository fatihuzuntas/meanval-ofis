import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { karsilikKurus, MusteriOdemeSatiriSemasi } from '@ofis/contracts';
import { MusteriDepo } from '../../src/musteri/depo.js';
import { detayGovdesi } from '../../src/musteri/gorunum.js';
import { kararliJson } from '../../src/netlestirme/kanit.js';
import { ShowcaseKesitSemasi } from '../../src/showcase/kesitSemasi.js';
import { dbKur } from './ortak.js';

type Satir = Record<string, unknown>;
type Ham = Satir & { payments: Satir[]; proposals: Satir[] };
const oku = (ad: string): Ham => JSON.parse(readFileSync(new URL(`./fixtures/${ad}`, import.meta.url), 'utf8')) as Ham;
// Ortak fixture Showcase'te yazılır, bayt eşit kopyalanır: 9999 site kararından ana teklif (USD), f…01 kısmi
// TL tahsilatla ödenmiş parça, f…02 onun bekleyen kalanı.
const ANA_SK = '99999999-9999-4999-8999-999999999999';
const EK = '00000000-0000-4000-8000-00000000006e';
const ODENEN = 'f0000000-0000-4000-8000-000000000001';
const KALAN = 'f0000000-0000-4000-8000-000000000002';
const SK_REF = 'sk-fedcba9876543210fedcba9876543210';
const YOK = 'e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0';

it('ortak v6 kesiti katı şemadan geçer, içerik özeti tutar ve tahsilat alanları yansımaya yazılır', () => {
  const k = ShowcaseKesitSemasi.parse(oku('kesit-ornek-v6.json'));
  expect(k.schema_version).toBe(6);
  const { customers, services, payments, proposals, invoices } = k;
  expect(createHash('sha256').update(kararliJson({ customers, services, payments, proposals, invoices })).digest('hex'))
    .toBe(k.content_hash);
  const db = dbKur();
  try {
    const depo = new MusteriDepo(db);
    depo.kesitUygula(k, 'https://a.test', 1000);
    expect(depo.durum().kesit_surumu).toBe(6);
    expect(depo.teklif(ANA_SK)).toMatchObject({ tur: 'ana', ust_teklif_id: null, fiyat_ref: SK_REF });
    expect(depo.teklifFiyatRefIle(SK_REF)?.id).toBe(ANA_SK);
    const odenen = depo.odeme(ODENEN);
    expect(odenen).toMatchObject({
      durum: 'odendi', tutar_kurus: 10000, para_birimi: 'USD', teklif_id: ANA_SK,
      tahsil_kurus: 500000, tahsil_para: 'TRY', kur_e4: 500000, kur_gunu: '2026-11-23', kur_kaynagi: 'tcmb_satis',
    });
    expect(karsilikKurus(odenen?.tahsil_kurus ?? 0, odenen?.kur_e4 ?? 1)).toBe(10000);
    expect(depo.odeme(KALAN)).toMatchObject({
      durum: 'bekliyor', bolunen_id: ODENEN, tahsil_kurus: null, tahsil_para: null, kur_e4: null, kur_gunu: null, kur_kaynagi: null,
    });
  } finally {
    db.kapat();
  }
});

it('v5 kesiti v6 yansımasının tahsilat alanlarını null yapar', () => {
  const db = dbKur();
  try {
    const depo = new MusteriDepo(db);
    depo.kesitUygula(ShowcaseKesitSemasi.parse(oku('kesit-ornek-v6.json')), 'https://a.test', 1000);
    const v5 = oku('kesit-ornek-v5.json');
    depo.kesitUygula(ShowcaseKesitSemasi.parse(v5), 'https://a.test', 2000);
    expect(depo.durum().kesit_surumu).toBe(5);
    const canli = depo.odemeler().filter((o) => o.silindi_at === null);
    expect(canli.length).toBeGreaterThan(0);
    expect(canli.every((o) => o.tahsil_kurus === null && o.kur_e4 === null && o.kur_kaynagi === null)).toBe(true);
    expect(depo.odeme(ODENEN)?.silindi_at).toBe(2000);
  } finally {
    db.kapat();
  }
});

const odeme = (k: Ham, id: string): Satir => {
  const o = k.payments.find((x) => x['id'] === id);
  if (o === undefined) throw new Error(`ödeme yok: ${id}`);
  return o;
};
const teklif = (k: Ham, id: string): Satir => {
  const t = k.proposals.find((x) => x['id'] === id);
  if (t === undefined) throw new Error(`teklif yok: ${id}`);
  return t;
};

it.each([
  ['olmayan üst teklif', (k: Ham) => { teklif(k, EK)['parent_proposal_id'] = YOK; }, 'proposals.parent_proposal_id'],
  ['kendi kendinin üstü', (k: Ham) => { teklif(k, EK)['parent_proposal_id'] = EK; }, 'proposals.parent_proposal_id'],
  ['olmayan teklife ödeme bağı', (k: Ham) => { odeme(k, KALAN)['proposal_id'] = YOK; }, 'payments.proposal_id'],
  ['eksik tahsilat alanı', (k: Ham) => { odeme(k, ODENEN)['fx_source'] = null; }, 'payments.settled_minor'],
  ['bekleyen satırda tahsilat', (k: Ham) => {
    Object.assign(odeme(k, KALAN), {
      settled_minor: 500000, settled_currency: 'TRY', fx_rate_e4: 500000, fx_rate_date: '2026-11-23', fx_source: 'elle',
    });
  }, 'payments.settled_minor'],
  ['TRY alacakta tahsilat', (k: Ham) => { odeme(k, ODENEN)['currency'] = 'TRY'; }, 'payments.settled_minor'],
] as const)('v6 bütünlük ihlali reddedilir: %s', (_ad, boz, yol) => {
  const k = oku('kesit-ornek-v6.json');
  boz(k);
  const sonuc = ShowcaseKesitSemasi.safeParse(k);
  expect(sonuc.success).toBe(false);
  expect(sonuc.error?.issues.map((i) => i.path.join('.'))).toContain(yol);
});

it.each([
  ['biçimsiz site bağı', 'proposals', ANA_SK, { pricing_ref: 'sk-1' }],
  ['bilinmeyen bağ öneki', 'proposals', ANA_SK, { pricing_ref: 'xk-fedcba9876543210fedcba9876543210' }],
  ['TRY dışı tahsilat birimi', 'payments', ODENEN, { settled_currency: 'USD' }],
  ['sınır altı kur', 'payments', ODENEN, { fx_rate_e4: 9999 }],
  ['bilinmeyen kaynak', 'payments', ODENEN, { fx_source: 'tcmb' }],
  ['eksik alan', 'payments', ODENEN, { fx_rate_date: undefined }],
] as const)('Showcase üreticisinin dışındaki v6 satırı reddedilir: %s', (_ad, dizi, id, bozuk) => {
  const k = oku('kesit-ornek-v6.json');
  k[dizi] = k[dizi].map((s) => (s['id'] === id ? JSON.parse(JSON.stringify({ ...s, ...bozuk })) as Satir : s));
  expect(ShowcaseKesitSemasi.safeParse(k).success).toBe(false);
});

it('v6 alanları v5 gövdesinde reddedilir; v1–v6 sürümlerinin hepsi okunur', () => {
  const v5 = oku('kesit-ornek-v5.json');
  expect(ShowcaseKesitSemasi.safeParse({ ...v5, payments: oku('kesit-ornek-v6.json').payments.slice(0, v5.payments.length) }).success)
    .toBe(false);
  expect(ShowcaseKesitSemasi.safeParse({ ...oku('kesit-ornek-v6.json'), schema_version: 5 }).success).toBe(false);
  for (const ad of ['kesit-ornek.json', 'kesit-ornek-v2.json', 'kesit-ornek-v3.json', 'kesit-ornek-v4.json', 'kesit-ornek-v5.json',
    'kesit-ornek-v6.json']) {
    expect(ShowcaseKesitSemasi.safeParse(oku(ad)).success, ad).toBe(true);
  }
});

it('müşteri detayı ödenmiş döviz satırında TL tahsilatını taşır (tcmb_satis → tcmb); katı sözleşmeden geçer', () => {
  const db = dbKur();
  try {
    const depo = new MusteriDepo(db);
    depo.kesitUygula(ShowcaseKesitSemasi.parse(oku('kesit-ornek-v6.json')), 'https://a.test', 1000);
    const m = depo.musteri('11111111-1111-4111-8111-111111111111');
    if (m === null) throw new Error('Müşteri eksik');
    const govde = detayGovdesi(m, depo.hizmetler(m.id), depo.odemeler(m.id), depo.teklifler(m.id), '2026-11-25');
    const odemeler = MusteriOdemeSatiriSemasi.array().parse(govde.odemeler);
    expect(odemeler.find((o) => o.id === ODENEN)?.tahsilat).toEqual({
      tutarKurus: 500000, paraBirimi: 'TRY', kurE4: 500000, kurGunu: '2026-11-23', kaynak: 'tcmb',
    });
    expect(odemeler.find((o) => o.id === KALAN)).not.toHaveProperty('tahsilat');
    db.run("UPDATE odeme_yansima SET kur_kaynagi = 'elle' WHERE id = ?", ODENEN);
    expect(detayGovdesi(m, [], depo.odemeler(m.id), [], '2026-11-25').odemeler.find((o) => o.id === ODENEN)?.tahsilat?.kaynak).toBe('elle');
  } finally {
    db.kapat();
  }
});
