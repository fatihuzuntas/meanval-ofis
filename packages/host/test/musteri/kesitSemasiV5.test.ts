import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { MusteriDepo } from '../../src/musteri/depo.js';
import { detayGovdesi } from '../../src/musteri/gorunum.js';
import { kararliJson } from '../../src/netlestirme/kanit.js';
import { ShowcaseKesitSemasi } from '../../src/showcase/kesitSemasi.js';
import { dbKur } from './ortak.js';

type Satir = Record<string, unknown>;
type Ham = Satir & { payments: Satir[]; proposals: Satir[]; counts: Record<string, number> };
const oku = (ad: string): Ham => JSON.parse(readFileSync(new URL(`./fixtures/${ad}`, import.meta.url), 'utf8')) as Ham;
// Ortak fixture Showcase'te yazılır, bayt eşit kopyalanır (SÖZLEŞME-P): ana kabul teklifi 6666, ona bağlı ek iş 006e.
const ANA = '66666666-6666-4666-8666-666666666666';
const EK = '00000000-0000-4000-8000-00000000006e';
const MUSTERI = '11111111-1111-4111-8111-111111111111';
const BASKA = '22222222-2222-4222-8222-222222222222';
const YOK = 'e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0';

it('ortak v5 kesiti katı şemadan geçer, içerik özeti beş diziyi kapsar ve yeni alanlar yansımaya yazılır', () => {
  const k = ShowcaseKesitSemasi.parse(oku('kesit-ornek-v5.json'));
  expect(k.schema_version).toBe(5);
  const { customers, services, payments, proposals, invoices } = k;
  expect(createHash('sha256').update(kararliJson({ customers, services, payments, proposals, invoices })).digest('hex'))
    .toBe(k.content_hash);
  const db = dbKur();
  try {
    const depo = new MusteriDepo(db);
    depo.kesitUygula(k, 'https://a.test', 1000);
    expect(depo.durum().kesit_surumu).toBe(5);
    expect(depo.teklif(EK)).toMatchObject({ tur: 'ek_is', ust_teklif_id: ANA, fiyat_ref: 'fk-0123456789abcdef0123456789abcdef', revizyon: 1 });
    expect(depo.teklif(ANA)).toMatchObject({ tur: 'ana', ust_teklif_id: null, fiyat_ref: null, revizyon: 2 });
    expect(depo.teklifFiyatRefIle('fk-0123456789abcdef0123456789abcdef')?.id).toBe(EK);
    expect(depo.odemeler().filter((o) => o.teklif_id === ANA)).toHaveLength(2);
    const m = depo.musteri(MUSTERI);
    if (m === null) throw new Error('müşteri yok');
    const detay = detayGovdesi(m, depo.hizmetler(MUSTERI), depo.odemeler(MUSTERI), depo.teklifler(MUSTERI), '2026-11-25');
    expect(detay.teklifler.find((t) => t.id === EK)).toMatchObject({ tur: 'ek_is', ustTeklifId: ANA });
  } finally {
    db.kapat();
  }
});

it.each([
  ['olmayan üst teklif', (k: Ham) => { const t = k.proposals.find((x) => x['id'] === EK); if (t) t['parent_proposal_id'] = YOK; }, 'proposals.parent_proposal_id'],
  ['kendi kendinin üstü', (k: Ham) => { const t = k.proposals.find((x) => x['id'] === EK); if (t) t['parent_proposal_id'] = EK; }, 'proposals.parent_proposal_id'],
  ['başka müşterinin üst teklifi', (k: Ham) => { const t = k.proposals.find((x) => x['id'] === ANA); if (t) t['customer_id'] = BASKA; }, 'proposals.parent_proposal_id'],
  ['olmayan teklife ödeme bağı', (k: Ham) => { const o = k.payments.find((x) => x['proposal_id'] === null); if (o) o['proposal_id'] = YOK; }, 'payments.proposal_id'],
  ['başka müşterinin teklifine ödeme', (k: Ham) => {
    const o = k.payments.find((x) => x['proposal_id'] === ANA);
    const t = k.proposals.find((x) => x['id'] === EK);
    if (o && t) { o['proposal_id'] = EK; t['customer_id'] = BASKA; t['parent_proposal_id'] = null; }
  }, 'payments.proposal_id'],
] as const)('bütünlük ihlali reddedilir: %s', (_ad, boz, yol) => {
  const k = oku('kesit-ornek-v5.json');
  boz(k);
  const sonuc = ShowcaseKesitSemasi.safeParse(k);
  expect(sonuc.success).toBe(false);
  expect(sonuc.error?.issues.map((i) => i.path.join('.'))).toContain(yol);
});

it.each([
  ['bilinmeyen tür', { kind: 'paket' }],
  ['biçimsiz fiyat bağı', { pricing_ref: 'fk-1' }],
  ['sıfır revizyon', { revision: 0 }],
  ['eksik alan', { revision: undefined }],
] as const)('Showcase üreticisinin dışındaki teklif reddedilir: %s', (_ad, bozuk) => {
  const k = oku('kesit-ornek-v5.json');
  k.proposals = k.proposals.map((t) => (t['id'] === EK ? JSON.parse(JSON.stringify({ ...t, ...bozuk })) as Satir : t));
  expect(ShowcaseKesitSemasi.safeParse(k).success).toBe(false);
});

it('v5 alanları v4 gövdesinde reddedilir; v4 kesiti hâlâ geçer ve yeni alanlar null kalır', () => {
  const v4 = oku('kesit-ornek-v4.json');
  expect(ShowcaseKesitSemasi.safeParse({ ...v4, proposals: oku('kesit-ornek-v5.json').proposals.slice(1) }).success).toBe(false);
  const db = dbKur();
  try {
    const depo = new MusteriDepo(db);
    depo.kesitUygula(ShowcaseKesitSemasi.parse(oku('kesit-ornek-v5.json')), 'https://a.test', 1000);
    depo.kesitUygula(ShowcaseKesitSemasi.parse(v4), 'https://a.test', 2000);
    expect(depo.durum().kesit_surumu).toBe(4);
    expect(depo.teklif(ANA)).toMatchObject({ tur: null, ust_teklif_id: null, fiyat_ref: null, revizyon: null, silindi_at: null });
    expect(depo.teklif(EK)?.silindi_at).toBe(2000);
    expect(depo.odemeler().filter((o) => o.silindi_at === null).every((o) => o.teklif_id === null)).toBe(true);
    const m = depo.musteri(MUSTERI);
    if (m === null) throw new Error('müşteri yok');
    const detay = detayGovdesi(m, depo.hizmetler(MUSTERI), depo.odemeler(MUSTERI), depo.teklifler(MUSTERI), '2026-11-25');
    expect(detay.teklifler.find((t) => t.id === ANA)).not.toHaveProperty('tur');
  } finally {
    db.kapat();
  }
});

it('v1–v5 sürümlerinin hepsi okunur', () => {
  for (const ad of ['kesit-ornek.json', 'kesit-ornek-v2.json', 'kesit-ornek-v3.json', 'kesit-ornek-v4.json', 'kesit-ornek-v5.json']) {
    expect(ShowcaseKesitSemasi.safeParse(oku(ad)).success, ad).toBe(true);
  }
});
