import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { MusteriDepo } from '../../src/musteri/depo.js';
import { kararliJson } from '../../src/netlestirme/kanit.js';
import { ShowcaseKesitSemasi } from '../../src/showcase/kesitSemasi.js';
import { dbKur } from './ortak.js';

type Ham = Record<string, unknown> & { payments: Record<string, unknown>[]; invoices: Record<string, unknown>[] };
const oku = (ad: string): Ham => JSON.parse(readFileSync(new URL(`./fixtures/${ad}`, import.meta.url), 'utf8')) as Ham;
// Ortak fixture Showcase'te yazılır, bayt eşit kopyalanır (SÖZLEŞME-F): taslak 0065 iki alacaklı, 0068 iptal.
const C1 = '00000000-0000-4000-8000-000000000065';
const C4 = '00000000-0000-4000-8000-000000000068';

it('ortak v4 kesiti katı şemadan geçer, içerik özeti beş diziyi kapsar ve yansımaya yazılır', () => {
  const k = ShowcaseKesitSemasi.parse(oku('kesit-ornek-v4.json'));
  expect(k.schema_version).toBe(4);
  const { customers, services, payments, proposals, invoices } = k;
  expect(createHash('sha256').update(kararliJson({ customers, services, payments, proposals, invoices })).digest('hex'))
    .toBe(k.content_hash);
  expect(new Set(invoices?.map((f) => f.status))).toEqual(new Set(['taslak', 'kesildi', 'iptal']));
  const db = dbKur();
  try {
    const depo = new MusteriDepo(db);
    depo.kesitUygula(k, 'https://a.test', 1000);
    expect(depo.durum().kesit_surumu).toBe(4);
    expect(depo.faturalar()).toHaveLength(4);
    expect(depo.fatura(C4)).toMatchObject({ durum: 'iptal', iptal_gerekce: 'Belge yeniden düzenlenecek', iptal_at: Date.parse('2026-11-25T09:00:00.000Z') });
    expect(depo.odemeler().filter((o) => o.fatura_id === C1)).toHaveLength(2);
    expect(depo.odemeler().find((o) => o.fatura_muaf_gerekce !== null)).toMatchObject({ fatura_muaf_at: Date.parse('2026-11-25T09:00:00.000Z') });
  } finally {
    db.kapat();
  }
});

it.each([
  ['iptal faturaya bağ', (k: Ham) => { const o = k.payments.find((x) => x['invoice_id'] === null); if (o) o['invoice_id'] = C4; }, 'payments.invoice_id'],
  ['olmayan fatura', (k: Ham) => { const o = k.payments.find((x) => x['invoice_id'] === null); if (o) o['invoice_id'] = 'e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0'; }, 'payments.invoice_id'],
  ['başka müşterinin faturası', (k: Ham) => { const f = k.invoices.find((x) => x['id'] === C1); if (f) f['customer_id'] = '22222222-2222-4222-8222-222222222222'; }, 'payments.invoice_id'],
  ['fatura sayımı', (k: Ham) => { (k['counts'] as Record<string, number>)['invoices'] = 3; }, 'counts.invoices'],
  ['olmayan müşteri', (k: Ham) => { const f = k.invoices.find((x) => x['id'] === C4); if (f) f['customer_id'] = 'e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0'; }, 'invoices.customer_id'],
] as const)('bütünlük ihlali reddedilir: %s', (_ad, boz, yol) => {
  const k = oku('kesit-ornek-v4.json');
  boz(k);
  const sonuc = ShowcaseKesitSemasi.safeParse(k);
  expect(sonuc.success).toBe(false);
  expect(sonuc.error?.issues.map((i) => i.path.join('.'))).toContain(yol);
});

it.each([
  ['küçük harf numara', { invoice_no: 'ars-2026-002' }],
  ['başı boşluklu numara', { invoice_no: ' ARS-2026-002' }],
  ['sözleşme dışı para birimi', { currency: 'GBP' }],
  ['boş oluşturma zamanı', { created_at: null }],
  ['boş not', { note: '' }],
  ['kısa iptal gerekçesi', { cancel_reason: 'ab' }],
] as const)('Showcase üreticisinin dışındaki fatura reddedilir: %s', (_ad, bozuk) => {
  const k = oku('kesit-ornek-v4.json');
  k.invoices = k.invoices.map((f) => (f['id'] === '00000000-0000-4000-8000-000000000066' ? { ...f, ...bozuk } : f));
  expect(ShowcaseKesitSemasi.safeParse(k).success).toBe(false);
});

it('fatura toplamı ödeme satırı üst sınırını aşabilir', () => {
  const k = oku('kesit-ornek-v4.json');
  k.invoices = k.invoices.map((f) => (f['id'] === C4 ? { ...f, total_minor: 12_000_000_000_000 } : f));
  expect(ShowcaseKesitSemasi.safeParse(k).success).toBe(true);
});

it('v3 kesiti hâlâ geçer; fatura alanları yoktur ve yansımada null kalır; v4 ↔ v3 geçişi', () => {
  const v3 = ShowcaseKesitSemasi.parse(oku('kesit-ornek-v3.json'));
  expect(v3.invoices).toBeUndefined();
  expect(ShowcaseKesitSemasi.safeParse(JSON.parse(JSON.stringify(v3))).success).toBe(true);
  const db = dbKur();
  try {
    const depo = new MusteriDepo(db);
    depo.kesitUygula(ShowcaseKesitSemasi.parse(oku('kesit-ornek-v4.json')), 'https://a.test', 1000);
    depo.kesitUygula(v3, 'https://a.test', 2000);
    expect(depo.durum().kesit_surumu).toBe(3);
    expect(depo.faturalar().every((f) => f.silindi_at === 2000)).toBe(true);
    expect(depo.odemeler().filter((o) => o.silindi_at === null).every((o) => o.fatura_id === null)).toBe(true);
    depo.kesitUygula(ShowcaseKesitSemasi.parse(oku('kesit-ornek-v4.json')), 'https://a.test', 3000);
    expect(depo.durum().kesit_surumu).toBe(4);
    expect(depo.faturalar().every((f) => f.silindi_at === null)).toBe(true);
  } finally {
    db.kapat();
  }
});
