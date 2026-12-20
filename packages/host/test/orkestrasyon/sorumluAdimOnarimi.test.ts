// Sorumlu adım onarımı: eski router kayıtlarında boş kalan sorumlu `project_id` açılışta doldurulur.
// Rol adımları (projesiz ya da açık proje bağlı) ve dolu satırlar değişmez; yapılandırma yoksa işlem yok.
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OfisYaml } from '@ofis/contracts';
import type { Db } from '../../src/db.js';
import { routerKur, sorumluAdimlariniOnar } from '../../src/orkestrasyon/router.js';
import { geciciDizin, kayit, kur, ofisYaml, testDb } from './yardimci.js';

let dizin: string;
let db: Db;
beforeEach(async () => {
  dizin = await geciciDizin();
  db = testDb();
});
afterEach(async () => {
  db.kapat();
  await rm(dizin, { recursive: true, force: true, maxRetries: 5 });
});

async function veri(): Promise<OfisYaml> {
  return ofisYaml(dizin, {
    calisanlar: [
      { id: 'yazar', oda: 'beyin', rol: 'Yazar', saglayici: 'claude', model: 'sonnet', hesap: 'claude-ana', kalkan: 'kapali' },
      { id: 'gelistirici', oda: 'beyin', rol: 'Geliştirici', saglayici: 'claude', model: 'sonnet', hesap: 'claude-ana', kalkan: 'kapali', projeler: ['kukla'] },
    ],
  });
}

/** Eski kayıt: görev + verilen (adım id, çalışan, proje) satırları. */
function eskiKayit(adimlar: Array<[string, string, string | null]>): void {
  db.run(`INSERT INTO task(id, created_at, source, prompt, target, status, sensitivity) VALUES ('t1', 1, 'kullanici', 'p', 'kukla', 'bitti', 'is')`);
  adimlar.forEach(([id, calisan, proje], i) => {
    db.run(`INSERT INTO step(id, task_id, idx, employee_id, project_id, instruction, status) VALUES (?, 't1', ?, ?, ?, '', 'bitti')`,
      id, i, calisan, proje);
  });
}

const projeler = (): Record<string, string | null> =>
  Object.fromEntries(db.all<{ id: string; project_id: string | null }>('SELECT id, project_id FROM step ORDER BY idx').map((s) => [s.id, s.project_id]));

const ESKI: Array<[string, string, string | null]> = [
  ['sorumlu-bos', 'kukla', null],
  ['sorumlu-dolu', 'kukla', 'diger'],
  ['rol-projesiz', 'yazar', null],
  ['rol-bagli', 'gelistirici', 'kukla'],
  ['rol-bos', 'gelistirici', null],
];

describe('sorumluAdimlariniOnar', () => {
  it('yalnız NULL sorumlu satırını doldurur; rol ve dolu satırlar aynen kalır', async () => {
    eskiKayit(ESKI);
    expect(sorumluAdimlariniOnar(db, await veri())).toBe(1);
    expect(projeler()).toEqual({
      'sorumlu-bos': 'kukla', 'sorumlu-dolu': 'diger', 'rol-projesiz': null, 'rol-bagli': 'kukla', 'rol-bos': null,
    });
  });

  it('yapılandırma yoksa hiçbir satıra dokunmaz', () => {
    eskiKayit(ESKI);
    expect(sorumluAdimlariniOnar(db, null)).toBe(0);
    expect(projeler()['sorumlu-bos']).toBeNull();
  });

  it('routerKur açılışta onarır; aynı DB’de ikinci açılış değişiklik yapmaz', async () => {
    eskiKayit(ESKI);
    const v = await veri();
    const ac = async (): Promise<void> => {
      const k = await kur(dizin, kayit(), {}, v, db);
      routerKur({
        servis: k.servis, db, olayYaz: (e) => k.yazici.yaz(e), etkin: () => v, adaptorler: kayit(),
        yetenekListe: async () => ({ satirlar: [], mcp: [], sonYoklama: null }), calismaDizini: join(dizin, 'gm-bos'),
      });
      k.yazici.kapat();
    };
    await ac();
    const ilk = projeler();
    expect(ilk['sorumlu-bos']).toBe('kukla');
    await ac();
    expect(projeler()).toEqual(ilk);
    expect(sorumluAdimlariniOnar(db, v)).toBe(0);
  });
});
