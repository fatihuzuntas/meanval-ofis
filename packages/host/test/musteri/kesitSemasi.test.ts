import { describe, expect, it } from 'vitest';
import { ShowcaseKesitSemasi } from '../../src/showcase/kesitSemasi.js';
import { fixtureOku, kesitTuret, type HamKesit } from './ortak.js';

const reddedilir = (k: unknown): void => {
  expect(ShowcaseKesitSemasi.safeParse(k).success).toBe(false);
};

describe('Showcase tam kesit şeması', () => {
  it('ortak fixture geçer', () => {
    const k = ShowcaseKesitSemasi.parse(fixtureOku());
    expect(k.counts).toEqual({ customers: 2, services: 2, payments: 1, proposals: 1 });
  });

  it.each<[string, (k: HamKesit) => void]>([
    ['bilinmeyen hizmet türü', (k) => { Object.assign(k.services[0] ?? {}, { type: 'eposta' }); }],
    ['bilinmeyen yansıtma', (k) => { Object.assign(k.services[0] ?? {}, { charge_mode: 'kismi' }); }],
    ['bilinmeyen ilişki', (k) => { Object.assign(k.customers[0] ?? {}, { relationship: 'bayi' }); }],
    ['ondalık tutar', (k) => { Object.assign(k.payments[0] ?? {}, { amount_minor: 1500.5 }); }],
    ['negatif tutar', (k) => { Object.assign(k.services[1] ?? {}, { amount_minor: -1 }); }],
    ['eksik alan', (k) => { delete (k.customers[0] as Partial<HamKesit['customers'][number]>).status; }],
    ['fazla alan', (k) => { Object.assign(k.customers[0] ?? {}, { email: 'a@b.test' }); }],
    ['bozuk gün', (k) => { Object.assign(k.services[0] ?? {}, { period_end: '2027-02-30' }); }],
    ['bozuk para birimi', (k) => { Object.assign(k.payments[0] ?? {}, { currency: 'try' }); }],
    ['bozuk kimlik', (k) => { Object.assign(k.customers[0] ?? {}, { id: 'musteri-1' }); }],
  ])('%s reddedilir', (_ad, bozan) => {
    reddedilir(kesitTuret(bozan));
  });

  it('counts uyuşmazlığı reddedilir', () => {
    const k = fixtureOku();
    k.counts.payments = 2;
    reddedilir(k);
  });

  it('sahipsiz customer_id ve service_id reddedilir', () => {
    reddedilir(kesitTuret((k) => { Object.assign(k.proposals[0] ?? {}, { customer_id: '99999999-9999-4999-8999-999999999999' }); }));
    reddedilir(kesitTuret((k) => { Object.assign(k.payments[0] ?? {}, { service_id: '99999999-9999-4999-8999-999999999999' }); }));
  });

  it('yinelenen kimlik reddedilir', () => {
    reddedilir(kesitTuret((k) => { const ilk = k.customers[0]; if (ilk) k.customers.push({ ...ilk }); }));
  });

  it('şema sürümü ve özet biçimi sabittir', () => {
    reddedilir({ ...fixtureOku(), schema_version: 2 });
    reddedilir({ ...fixtureOku(), content_hash: 'ABC' });
  });
});
