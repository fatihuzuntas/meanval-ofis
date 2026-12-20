// İpucu engeli: arşiv kartına ret/erteleme aktif projede salona kartını da bastırır.
import { afterEach, beforeEach, expect, it } from 'vitest';
import { dbAc, type Db } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { ipucuEngelli } from '../../src/yasam/depo.js';

const GUN = 86_400_000;
const simdi = Date.UTC(2026, 10, 24);
const arsivMs = 90 * GUN;

let db: Db;
beforeEach(() => {
  db = dbAc(':memory:');
  migrationUygula(db);
});
afterEach(() => { db.kapat(); });

function ipucuEkle(kural: string, yanit: 'kabul' | 'ertele' | 'sorma' | null, erteleme: number | null = null): void {
  db.run('INSERT INTO lifecycle_hint(project_id, rule, created_at, answer, snooze_until) VALUES (?, ?, ?, ?, ?)',
    'p', kural, simdi - 5 * GUN, yanit, erteleme);
}

it('arşive "bir daha sorma" aktif projede salona kartını engeller', () => {
  ipucuEkle('arsive', 'sorma');
  expect(ipucuEngelli(db, 'p', 'salona', 'aktif', simdi, arsivMs)).toBe(true);
});

it('arşive ertelemesi süresince salona engelli, süre geçince serbest', () => {
  ipucuEkle('arsive', 'ertele', simdi + GUN);
  expect(ipucuEngelli(db, 'p', 'salona', 'aktif', simdi, arsivMs)).toBe(true);
  expect(ipucuEngelli(db, 'p', 'salona', 'aktif', simdi + 2 * GUN, arsivMs)).toBe(false);
});

it('ertelemesi geçmişte kalan arşiv kartı engellemez', () => {
  ipucuEkle('arsive', 'ertele', simdi - GUN);
  expect(ipucuEngelli(db, 'p', 'salona', 'aktif', simdi, arsivMs)).toBe(false);
});

it('arşive kabul salona kartını engellemez', () => {
  ipucuEkle('arsive', 'kabul');
  expect(ipucuEngelli(db, 'p', 'salona', 'aktif', simdi, arsivMs)).toBe(false);
});

it('mevcut yön: salona reddi aktif projede arşivi engeller', () => {
  ipucuEkle('salona', 'sorma');
  expect(ipucuEngelli(db, 'p', 'arsive', 'aktif', simdi, arsivMs)).toBe(true);
});

function gecisEkle(onceki: string, durum: string, zaman: number): void {
  db.run(`INSERT INTO project_transition(project_id, from_status, to_status, source, at) VALUES ('p', ?, ?, 'kullanici', ?)`,
    onceki, durum, zaman);
}

it('beklemedeyken verilen arşiv reddi aktife dönüşten sonra salona kuralına taşınmaz', () => {
  ipucuEkle('arsive', 'sorma');
  gecisEkle('beklemede', 'aktif', simdi - 2 * GUN);
  expect(ipucuEngelli(db, 'p', 'salona', 'aktif', simdi, arsivMs)).toBe(false);
  expect(ipucuEngelli(db, 'p', 'arsive', 'aktif', simdi, arsivMs)).toBe(true);
});

it('aktife geçişten sonra verilen arşiv reddi salonayı engeller', () => {
  gecisEkle('beklemede', 'aktif', simdi - 10 * GUN);
  ipucuEkle('arsive', 'sorma');
  expect(ipucuEngelli(db, 'p', 'salona', 'aktif', simdi, arsivMs)).toBe(true);
});
