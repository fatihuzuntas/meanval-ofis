// Otomatik devam nedeni `run.auto_resume` sütununda (göç 011). Göç öncesi koşular (NULL) için eski
// `kosular/<runId>/otomatik-devam` dosyası bir kez okunur ve sütuna taşınır.
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db.js';
import { GorevDeposu, type KosuSatiri } from '../../src/orkestrasyon/depo.js';
import { OTOMATIK_DEVAM_DOSYASI, otomatikDenemeSayisi, otomatikDevamMi } from '../../src/orkestrasyon/devam.js';
import { geciciDizin, testDb } from './yardimci.js';

let dizin: string;
let kosular: string;
let db: Db;
let depo: GorevDeposu;
beforeEach(async () => {
  dizin = await geciciDizin();
  kosular = join(dizin, 'kosular');
  db = testDb();
  depo = new GorevDeposu(db);
  depo.gorevEkle('g', 'p', 'c', 1);
  depo.adimEkle('a', 'g', 'c', null, 't');
});
afterEach(async () => {
  db.kapat();
  await rm(dizin, { recursive: true, force: true });
});

function kosu(id: string, deneme: number): void {
  depo.kosuEkle({
    id, adimId: 'a', deneme, saglayici: 'claude', hesapId: 'h', model: 'm', cwd: '/yok', configHash: 'x',
    yetenekProfili: '{}', kurumId: null, oturumId: 'o1',
  });
  depo.kosuBasladi(id, deneme);
}
/** Göç 011 öncesi yazılmış koşu: sütun bilinmiyor. */
function eskiKosu(id: string, deneme: number): void {
  kosu(id, deneme);
  db.run('UPDATE run SET auto_resume = NULL WHERE id = ?', id);
}
async function isaretDosyasi(id: string): Promise<void> {
  await mkdir(join(kosular, id), { recursive: true });
  await writeFile(join(kosular, id, OTOMATIK_DEVAM_DOSYASI), '');
}
const sutun = (id: string) => db.get<{ auto_resume: number | null }>('SELECT auto_resume FROM run WHERE id = ?', id)?.auto_resume;

describe('otomatik devam işareti DB sütununda', () => {
  it('yeni koşu 0 ile yazılır; işaret sütunu 1 yapar, dosya yazılmaz', async () => {
    kosu('r1', 1);
    expect(sutun('r1')).toBe(0);
    expect(otomatikDevamMi(depo, kosular, 'r1')).toBe(false);
    depo.otomatikDevamIsaretle('r1');
    expect(sutun('r1')).toBe(1);
    expect(otomatikDevamMi(depo, kosular, 'r1')).toBe(true);
  });

  it('yeni koşuda (0) artık kalmış eski dosya sayılmaz', async () => {
    kosu('r1', 1);
    await isaretDosyasi('r1');
    expect(otomatikDevamMi(depo, kosular, 'r1')).toBe(false);
  });

  it('göç öncesi koşu: dosya varsa 1, yoksa 0 olarak sütuna taşınır', async () => {
    eskiKosu('r1', 1);
    eskiKosu('r2', 2);
    await isaretDosyasi('r2');
    expect(otomatikDevamMi(depo, kosular, 'r1')).toBe(false);
    expect(otomatikDevamMi(depo, kosular, 'r2')).toBe(true);
    expect([sutun('r1'), sutun('r2')]).toEqual([0, 1]);
  });

  it('deneme sayısı eski (dosyalı) ve yeni (sütunlu) otomatik devamları birlikte sayar', async () => {
    eskiKosu('r1', 1);
    eskiKosu('r2', 2);
    await isaretDosyasi('r2');
    kosu('r3', 3);
    depo.otomatikDevamIsaretle('r3');
    kosu('r4', 4);
    const son = depo.kosu('r4') as KosuSatiri;
    expect(otomatikDenemeSayisi(depo, kosular, son)).toBe(2);
  });
});
