import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { MusteriDepo } from '../../src/musteri/depo.js';
import { kararliJson } from '../../src/netlestirme/kanit.js';
import { ShowcaseKesitSemasi } from '../../src/showcase/kesitSemasi.js';
import { dbKur, fixtureOku } from './ortak.js';

const oku = (ad: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${ad}`, import.meta.url), 'utf8'));

it('ortak v3 kesiti katı şemadan geçer, içerik özeti ve yansıma alanları eşleşir', () => {
  const k = ShowcaseKesitSemasi.parse(oku('kesit-ornek-v3.json'));
  expect(k.schema_version).toBe(3);
  const { customers, services, payments, proposals } = k;
  expect(createHash('sha256').update(kararliJson({ customers, services, payments, proposals })).digest('hex')).toBe(k.content_hash);
  const db = dbKur();
  try {
    const depo = new MusteriDepo(db);
    depo.kesitUygula(k, 'https://a.test', 1000);
    expect(depo.durum().kesit_surumu).toBe(3);
    expect(depo.musteri('22222222-2222-4222-8222-222222222222')?.ucret_erteleme_bitis).not.toBeNull();
    expect(depo.hizmet('44444444-4444-4444-8444-444444444444')).toMatchObject({ kok_tarih: '2025-01-05' });
    const parca = payments.find((o) => o.split_from_id !== null);
    expect(parca).toBeDefined();
    expect(depo.odeme(parca?.id ?? '')).toMatchObject({ tur: 'bakim', bolunen_id: parca?.split_from_id, revizyon: parca?.revision });
    const yanlis = { ...k, payments: payments.map((o) => ({ ...o, kind: 'bilinmiyor' })) };
    expect(ShowcaseKesitSemasi.safeParse(yanlis).success).toBe(false);
  } finally {
    db.kapat();
  }
});

it.each([fixtureOku(), oku('kesit-ornek-v2.json')])('v1/v2 yeni sütunları null olarak çözer', (ham) => {
  const k = ShowcaseKesitSemasi.parse(ham);
  expect(k.customers[0]).toMatchObject({ annual_fee_deferred_until: null, annual_fee_deferral_reason: null });
  expect(k.services[0]).toMatchObject({ anchor_date: null, included_until: null });
  expect(k.payments[0]).toMatchObject({ kind: null, period_start: null, period_end: null, revision: null, split_from_id: null, collection_ref: null });
});
