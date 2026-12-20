// Önceki çalışma izi: boş (yalnız migration'lı) ofis.db ilk kurulumu engellemez; iş kaydı varsa engeller.
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { ConfigYukleyici } from '../../src/config/yukleyici.js';
import { dbAc } from '../../src/db.js';
import { MIGRATIONLAR, migrationUygula } from '../../src/migrations/index.js';
import { testOnayAnahtariAl } from './kurulum.js';

const GECERLI_FIXTURE = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'config', 'gecerli-v4.yaml');
const dizinler: string[] = [];

afterEach(async () => {
  await Promise.all(dizinler.splice(0).map(d => rm(d, { recursive: true, force: true })));
});

async function hazirla(): Promise<{ yol: string; veriDizini: string }> {
  const dizin = await mkdtemp(join(tmpdir(), 'ofis-calisma-izi-'));
  dizinler.push(dizin);
  const yol = join(dizin, 'ofis.yaml');
  await cp(GECERLI_FIXTURE, yol);
  return { yol, veriDizini: join(dizin, 'calisma') };
}

function migreEdilmisDbYarat(veriDizini: string, isKaydi: boolean): void {
  const db = dbAc(join(veriDizini, 'ofis.db'));
  try {
    migrationUygula(db, MIGRATIONLAR);
    if (isKaydi) {
      db.run("INSERT INTO task(id, created_at, source, prompt, target, status) VALUES('t1', 1, 'kullanici', 'p', 'h', 'bitti')");
    }
  } finally {
    db.kapat();
  }
}

describe('ConfigYukleyici önceki çalışma izi', () => {
  it('host ofis.db dosyasını yarattı ama iş kaydı yok: gerçek ilk kurulum "onay kaydı yok" hatasına düşmez', async () => {
    const { yol, veriDizini } = await hazirla();
    await mkdir(veriDizini, { recursive: true });
    migreEdilmisDbYarat(veriDizini, false);
    const sonuc = await new ConfigYukleyici(yol, { veriDizini, onayAnahtariAl: testOnayAnahtariAl }).yukle();
    expect(JSON.stringify(sonuc)).not.toContain('onay kaydı');
  });

  it('ofis.db içinde iş kaydı varsa onay kaydının yokluğu hata sayılır', async () => {
    const { yol, veriDizini } = await hazirla();
    await mkdir(veriDizini, { recursive: true });
    migreEdilmisDbYarat(veriDizini, true);
    const sonuc = await new ConfigYukleyici(yol, { veriDizini, onayAnahtariAl: testOnayAnahtariAl }).yukle();
    expect(JSON.stringify(sonuc)).toContain('onay kaydı');
  });

  it('SQLite olarak okunamayan ofis.db iz sayılır (fail-closed)', async () => {
    const { yol, veriDizini } = await hazirla();
    await mkdir(veriDizini, { recursive: true });
    await writeFile(join(veriDizini, 'ofis.db'), 'sqlite değil');
    const sonuc = await new ConfigYukleyici(yol, { veriDizini, onayAnahtariAl: testOnayAnahtariAl }).yukle();
    expect(JSON.stringify(sonuc)).toContain('onay kaydı');
  });
});
