// Müşteri yansıması testlerinin ortak yardımcıları: iki repoda aynı fixture, bellek DB ve sahte Showcase HTTP.
import { readFileSync } from 'node:fs';
import { fetchSarmalOlustur, type FetchSarmal } from '../../src/ag/fetchSarmal.js';
import { dbAc, type Db } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { KesitIstemcisi } from '../../src/musteri/istemci.js';
import { MusteriServisi } from '../../src/musteri/servis.js';
import { ShowcaseBellekAnahtarlari } from '../../src/showcase/anahtar.js';
import type { ShowcaseKesit } from '../../src/showcase/kesitSemasi.js';

export const SHOWCASE_URL = 'https://showcase.meanval.test';
export const DEFTER_TOKEN = 'ofis-ledger-read-token-gizli-1234567890';
export const OKUMA_TOKEN = 'ofis-finance-read-token-gizli-0987654321';

export type HamKesit = ShowcaseKesit;

export function fixtureOku(): HamKesit {
  return JSON.parse(readFileSync(new URL('./fixtures/kesit-ornek.json', import.meta.url), 'utf8')) as HamKesit;
}

/** Dizilere göre `counts` düzeltilmiş ve özeti değişmiş kopya. */
export function kesitTuret(degistir: (k: HamKesit) => void, ozet = 'a'.repeat(64)): HamKesit {
  const k = fixtureOku();
  degistir(k);
  k.counts = { customers: k.customers.length, services: k.services.length, payments: k.payments.length, proposals: k.proposals.length };
  k.content_hash = ozet;
  return k;
}

export function dbKur(yol = ':memory:'): Db {
  const db = dbAc(yol);
  migrationUygula(db);
  return db;
}

export interface SahteYanit {
  durum?: number;
  govde?: unknown;
  ham?: string;
  basliklar?: Record<string, string>;
}

export interface SahteShowcase {
  ag: FetchSarmal;
  istekler: { url: string; auth: string | null }[];
  yanit: (y: SahteYanit | (() => SahteYanit | Promise<SahteYanit>)) => void;
}

export function sahteShowcase(url: string | null = SHOWCASE_URL): SahteShowcase {
  const istekler: SahteShowcase['istekler'] = [];
  let sonraki: SahteYanit | (() => SahteYanit | Promise<SahteYanit>) = { govde: fixtureOku() };
  const fetchFn: typeof globalThis.fetch = async (girdi, init) => {
    istekler.push({ url: String(girdi), auth: new Headers(init?.headers).get('authorization') });
    const y = typeof sonraki === 'function' ? await sonraki() : sonraki;
    return new Response(y.ham ?? JSON.stringify(y.govde), {
      status: y.durum ?? 200, headers: { 'content-type': 'application/json', ...y.basliklar },
    });
  };
  const ag = fetchSarmalOlustur({ fetchFn, ...(url === null ? {} : { showcaseUrl: url }) });
  return { ag, istekler, yanit: (y) => { sonraki = y; } };
}

export function anahtarlar(defter: string | null = DEFTER_TOKEN): ShowcaseBellekAnahtarlari {
  return new ShowcaseBellekAnahtarlari({
    'ofis.showcase.okuma': OKUMA_TOKEN,
    ...(defter === null ? {} : { 'ofis.showcase.defter': defter }),
  });
}

export function servisKur(db: Db, sahte = sahteShowcase(), saat = () => Date.parse('2026-11-25T09:00:00.000Z')) {
  const istemci = new KesitIstemcisi({ ag: sahte.ag, anahtarlar: anahtarlar(), saat });
  const servis = new MusteriServisi({ db, istemci, saat });
  return { servis, istemci, sahte };
}
