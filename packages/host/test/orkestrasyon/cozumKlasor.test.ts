// A4 — Görev cwd çözümü: yol → envanter localPath → proje_klasoru_yok, realpath garantisi.
import { realpathSync } from 'node:fs';
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GOREV_HATA_KODLARI, OfisYamlSemasi } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EnvanterDeposu } from '../../src/github/depo.js';
import { calisanCoz } from '../../src/orkestrasyon/cozum.js';
import { bekle, durum, geciciDizin, kayit, kur, ofisYaml, SahteAdaptor, testDb, type Kurulum } from './yardimci.js';

let dizin: string;
let k: Kurulum | undefined;

beforeEach(async () => { dizin = await geciciDizin(); });
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true });
});

const tamam = () => () => ({
  oturumId: 'o-1',
  olaylar: [{ type: 'started' as const }, { type: 'done' as const, rapor: 'tamam' }],
});

describe('A4 cwd çözümü', () => {
  it('yalnız envanter localPath kaydı olan proje görev alır ve realpath cwd kullanır', async () => {
    const klon = join(dizin, 'klon-depo');
    await mkdir(klon, { recursive: true });
    const temel = await ofisYaml(dizin);
    const veri = OfisYamlSemasi.parse({
      ...temel,
      projeler: {
        ...temel.projeler,
        klonlu: {
          kurum: 'meanval',
          repoId: 'org/klonlu',
          durum: 'aktif',
          sorumlu: { saglayici: 'codex', model: 'gpt-6.1-terra', hesap: 'codex-ana', kalkan: 'kapali' },
        },
      },
    });
    const db = testDb();
    new EnvanterDeposu(db).tohumIceAktar([
      { fullName: 'org/klonlu', roles: ['owner'], suggestedState: 'aktif', localPath: klon },
    ]);
    const codex = new SahteAdaptor('codex', tamam());
    k = await kur(dizin, kayit(codex), {}, veri, db);
    await k.servis.baslat();

    const s = await k.servis.olustur({ calisanId: 'klonlu', prompt: 'test' });
    await bekle(() => durum(k!.db, s.kosuId) === 'bitti');
    expect(codex.tanimlar[0]?.cwd).toBe(realpathSync(klon));
  });

  it('olmayan klasör, dosya yolu ve cloning durumundaki envanter kaydı proje_klasoru_yok fırlatır', async () => {
    const dosya = join(dizin, 'dosya.txt');
    await writeFile(dosya, 'icerik');
    const temel = await ofisYaml(dizin);
    const veri = OfisYamlSemasi.parse({
      ...temel,
      projeler: {
        ...temel.projeler,
        yolsuz: {
          kurum: 'meanval',
          repoId: 'org/yolsuz',
          durum: 'aktif',
          sorumlu: { saglayici: 'codex', model: 'gpt-6.1-terra', hesap: 'codex-ana', kalkan: 'kapali' },
        },
        eksik: {
          kurum: 'meanval',
          yol: join(dizin, 'yok-boyle-klasor'),
          durum: 'aktif',
          sorumlu: { saglayici: 'codex', model: 'gpt-6.1-terra', hesap: 'codex-ana', kalkan: 'kapali' },
        },
        dosyali: {
          kurum: 'meanval',
          yol: dosya,
          durum: 'aktif',
          sorumlu: { saglayici: 'codex', model: 'gpt-6.1-terra', hesap: 'codex-ana', kalkan: 'kapali' },
        },
      },
    });
    const db = testDb();
    const yamlYolu = join(dizin, 'yaml', 'ofis.yaml');
    expect(() => calisanCoz(veri, 'yolsuz', undefined, yamlYolu, db)).toThrowError();
    try {
      calisanCoz(veri, 'yolsuz', undefined, yamlYolu, db);
    } catch (e) {
      expect(e).toMatchObject({ kod: GOREV_HATA_KODLARI.projeKlasoruYok });
    }
    try {
      calisanCoz(veri, 'eksik', undefined, yamlYolu, db);
    } catch (e) {
      expect(e).toMatchObject({ kod: GOREV_HATA_KODLARI.projeKlasoruYok });
    }
    try {
      calisanCoz(veri, 'dosyali', undefined, yamlYolu, db);
    } catch (e) {
      expect(e).toMatchObject({ kod: GOREV_HATA_KODLARI.projeKlasoruYok });
    }

    // clone_state = 'cloning' yerel hazır sayılmaz.
    const yari = join(dizin, 'yari-klon');
    await mkdir(yari, { recursive: true });
    new EnvanterDeposu(db).tohumIceAktar([
      { fullName: 'org/yolsuz', roles: ['owner'], suggestedState: 'aktif', localPath: yari },
    ]);
    db.run("UPDATE repo_inventory SET clone_state = 'cloning' WHERE normalized_full_name = 'org/yolsuz'");
    try {
      calisanCoz(veri, 'yolsuz', undefined, yamlYolu, db);
      expect.unreachable('cloning projesi çözülmemeli');
    } catch (e) {
      expect(e).toMatchObject({ kod: GOREV_HATA_KODLARI.projeKlasoruYok });
    }
    db.kapat();
  });

  it('sembolik bağlı proje yolunu realpath ile döndürür', async () => {
    const gercek = join(dizin, 'gercek-depo');
    const bag = join(dizin, 'bag-depo');
    await mkdir(gercek, { recursive: true });
    await symlink(gercek, bag);
    const temel = await ofisYaml(dizin);
    const veri = OfisYamlSemasi.parse({
      ...temel,
      projeler: {
        ...temel.projeler,
        bagli: {
          kurum: 'meanval',
          yol: bag,
          durum: 'aktif',
          sorumlu: { saglayici: 'codex', model: 'gpt-6.1-terra', hesap: 'codex-ana', kalkan: 'kapali' },
        },
      },
    });
    const cozum = calisanCoz(veri, 'bagli', undefined, join(dizin, 'yaml', 'ofis.yaml'));
    expect(cozum.cwd).toBe(realpathSync(gercek));
  });
});
