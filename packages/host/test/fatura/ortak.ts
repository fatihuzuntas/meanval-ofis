// Fatura testlerinin ortak yardımcıları: yerel v4 senaryo fixture'ı (ortak sözleşme fixture'ı değil), bellek DB ve sahte saatli servis.
import type { FaturaVarsayilani } from '@ofis/contracts';
import { readFileSync } from 'node:fs';
import { FaturaServisi } from '../../src/fatura/servis.js';
import type { FaturaKuyrukGirdisi } from '../../src/fatura/kuyruk.js';
import { MusteriDepo, type OdemeYansimaSatiri } from '../../src/musteri/depo.js';
import { ShowcaseKesitSemasi, type ShowcaseKesit } from '../../src/showcase/kesitSemasi.js';
import { dbKur, servisKur } from '../oneri/ortak.js';

export const M1 = '11111111-1111-4111-8111-111111111111';
export const HB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const C1 = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1';
export const C2 = 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2';
export const O = {
  bakimOdendi: '55555555-5555-4555-8555-555555555555', bakimAcik: '88888888-8888-4888-8888-888888888888',
  pesinat: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', ara: 'd1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1',
  tasarim: 'd2d2d2d2-d2d2-4d2d-8d2d-d2d2d2d2d2d2', bagis: 'd3d3d3d3-d3d3-4d3d-8d3d-d3d3d3d3d3d3',
  hosting: 'd4d4d4d4-d4d4-4d4d-8d4d-d4d4d4d4d4d4',
} as const;
export const HEDEF = 'https://showcase.example';
export const gunAni = (gun: string): number => Date.parse(`${gun}T06:00:00.000Z`);

export function faturaKesiti(): ShowcaseKesit {
  return ShowcaseKesitSemasi.parse(JSON.parse(readFileSync(new URL('./fixtures/fatura-senaryo-v4.json', import.meta.url), 'utf8')));
}

export function faturaKur(gun = '2026-11-25', kesit = faturaKesiti(), varsayilan: FaturaVarsayilani = 'gerekli') {
  const db = dbKur();
  const musteri = new MusteriDepo(db);
  const oneri = servisKur(db);
  const durum = { simdi: gunAni(gun), guncel: true };
  const fatura = new FaturaServisi(musteri, oneri.servis, () => durum.guncel, () => durum.simdi);
  // Eski testler göç 024 öncesi davranışla koşar: varsayılan `gerekli` (yeni varsayılan `gerekmez` ayrıca denenir).
  fatura.depo.varsayilanYaz(varsayilan, durum.simdi);
  musteri.kesitUygula(kesit, HEDEF, durum.simdi);
  return { db, musteri, oneri, durum, fatura };
}

/** Ödenmemiş, faturasız yeni alacak satırı (saf testler için). */
export function yeniOdeme(g: FaturaKuyrukGirdisi, id: string, ek: Partial<OdemeYansimaSatiri> = {}): OdemeYansimaSatiri {
  const temel = g.odemeler.find((o) => o.id === O.ara);
  if (temel === undefined) throw new Error('Fixture alacağı eksik');
  return { ...temel, id, fatura_id: null, durum: 'bekliyor', odeme_tarihi: null, ...ek };
}
