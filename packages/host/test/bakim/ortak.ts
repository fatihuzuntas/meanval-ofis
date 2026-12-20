import type { Katalog } from '@ofis/contracts';
import { readFileSync } from 'node:fs';
import { BakimServisi } from '../../src/bakim/servis.js';
import { MusteriDepo } from '../../src/musteri/depo.js';
import { ShowcaseKesitSemasi, type ShowcaseKesit } from '../../src/showcase/kesitSemasi.js';
import { dbKur, H2, M1, servisKur } from '../oneri/ortak.js';

export const ODEME = '66666666-6666-4666-8666-666666666666';
export const KALAN = '88888888-8888-4888-8888-888888888888';
export const HEDEF = 'https://showcase.example';
export const gunAni = (gun: string): number => Date.parse(`${gun}T06:00:00.000Z`);

export function bakimKesiti(): ShowcaseKesit {
  const yol = new URL('../musteri/fixtures/kesit-ornek-v3.json', import.meta.url);
  const kesit = ShowcaseKesitSemasi.parse(JSON.parse(readFileSync(yol, 'utf8')));
  const h = kesit.services.find((s) => s.id === H2);
  if (h === undefined) throw new Error('Bakım fixture satırı eksik');
  Object.assign(h, {
    anchor_date: '2025-01-05', included_until: '2027-01-05', period_start: '2026-01-05', period_end: '2027-01-05',
    amount_minor: 1500050, created_at: '2025-01-05T00:00:00.000Z', revision: 2,
  });
  kesit.payments = [];
  kesit.counts.payments = 0;
  return kesit;
}

export function bekciKur(gun = '2026-11-25', kesit = bakimKesiti()) {
  const db = dbKur();
  const musteri = new MusteriDepo(db);
  const oneri = servisKur(db);
  const durum: { simdi: number; guncel: boolean; tarife: Katalog['bakimTarifesi'] } = { simdi: gunAni(gun), guncel: true, tarife: null };
  const bakim = new BakimServisi(musteri, oneri.servis, () => durum.guncel, () => durum.simdi, { tarife: () => durum.tarife });
  musteri.kesitUygula(kesit, HEDEF, durum.simdi);
  return { db, musteri, oneri, durum, bakim, girdi: () => {
    const g = bakim.girdi(M1);
    if (g === null) throw new Error('Müşteri fixture satırı eksik');
    return g;
  } };
}
