// Klonla-çalıştır çakışma nedeni RPC sonucuna taşınır (masaüstü Türkçe metin gösterir; ör. takma_ad_dogrulanamadi).
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { RepoKlonlaCalistirSonucuSemasi } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/db.js';
import { dbKur, geciciVeri, servisKur } from './yardimci.js';

let dizin: string;
let db: Db;
beforeEach(async () => {
  dizin = await geciciVeri();
  db = dbKur();
});
afterEach(async () => {
  db.kapat();
  await rm(dizin, { recursive: true, force: true });
});

describe('klonlaCalistir çakışma nedeni', () => {
  it('git-siz mevcut klasör: cakismaNedeni gitsiz, sözleşmeye uyar', async () => {
    const klonKoku = join(dizin, 'klonlar');
    await mkdir(join(klonKoku, 'proje'), { recursive: true });
    const git = vi.fn(async () => ({ kod: 0, cikti: '' }));
    const { servis } = servisKur(db, join(dizin, 'veri'), {}, { klonKoku: () => klonKoku, gitCalistir: git });
    const s = await servis.klonlaCalistir({ projeId: 'proje', repo: 'sahip/proje' });
    expect(RepoKlonlaCalistirSonucuSemasi.parse(s)).toMatchObject({ durum: 'cakisma', cakismaNedeni: 'gitsiz', oneriAd: 'proje-2' });
    servis.kapat();
  });
});
