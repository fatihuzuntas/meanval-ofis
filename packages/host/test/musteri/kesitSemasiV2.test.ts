import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MusteriDepo } from '../../src/musteri/depo.js';
import { ShowcaseKesitSemasi } from '../../src/showcase/kesitSemasi.js';
import { dbKur, fixtureOku } from './ortak.js';

type Ham = Record<string, unknown> & { customers: Record<string, unknown>[]; services: Record<string, unknown>[] };
const v2Oku = (): Ham => JSON.parse(readFileSync(new URL('./fixtures/kesit-ornek-v2.json', import.meta.url), 'utf8')) as Ham;

describe('Showcase kesit şema sürümü 2', () => {
  it('v2 fixture geçer; revizyon, tanımlayıcı ve bitiş kaynağı taşınır', () => {
    const k = ShowcaseKesitSemasi.parse(v2Oku());
    expect(k.schema_version).toBe(2);
    expect(k.customers[0]?.revision).toBe(3);
    expect(k.services[0]).toMatchObject({ revision: 2, identifier: 'ornek.test', expiry_source: 'rdap' });
  });

  it('v1 çözülünce v2 alanları null olur', () => {
    const k = ShowcaseKesitSemasi.parse(fixtureOku());
    expect(k.schema_version).toBe(1);
    expect(k.customers.every((m) => m.revision === null)).toBe(true);
    expect(k.services[0]).toMatchObject({ revision: null, identifier: null, expiry_source: null, expiry_verified_at: null });
  });

  it.each<[string, (k: Ham) => void]>([
    ['v2 revizyonsuz müşteri', (k) => { delete k.customers[0]?.['revision']; }],
    ['v2 sıfır revizyon', (k) => { Object.assign(k.services[0] ?? {}, { revision: 0 }); }],
    ['v2 bilinmeyen bitiş kaynağı', (k) => { Object.assign(k.services[0] ?? {}, { expiry_source: 'tahmin' }); }],
    ['v2 büyük harfli tanımlayıcı', (k) => { Object.assign(k.services[0] ?? {}, { identifier: 'Ornek.test' }); }],
    ['v2 fazla alan', (k) => { Object.assign(k.services[0] ?? {}, { notes: 'x' }); }],
    ['v1 gövdesinde v2 alanı', (k) => { k['schema_version'] = 1; }],
    ['bilinmeyen sürüm', (k) => { k['schema_version'] = 4; }],
  ])('%s reddedilir', (_ad, boz) => {
    const k = v2Oku();
    boz(k);
    expect(ShowcaseKesitSemasi.safeParse(k).success).toBe(false);
  });

  it('depo v2 alanlarını yazar, v1 kesitinde NULL bırakır', () => {
    const db = dbKur();
    const depo = new MusteriDepo(db);
    depo.kesitUygula(ShowcaseKesitSemasi.parse(v2Oku()), 'https://a.test', 1000);
    expect(depo.hizmet('33333333-3333-4333-8333-333333333333')).toMatchObject({
      revizyon: 2, tanimlayici: 'ornek.test', bitis_kaynagi: 'rdap', bitis_dogrulama_at: Date.parse('2026-11-20T09:30:00.000Z'),
    });
    expect(depo.musteri('11111111-1111-4111-8111-111111111111')?.revizyon).toBe(3);
    depo.kesitUygula(ShowcaseKesitSemasi.parse(fixtureOku()), 'https://a.test', 2000);
    expect(depo.hizmet('33333333-3333-4333-8333-333333333333')).toMatchObject({ revizyon: null, tanimlayici: null });
    db.kapat();
  });
});
