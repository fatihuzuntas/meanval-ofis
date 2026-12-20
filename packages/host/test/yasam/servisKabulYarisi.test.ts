import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { BellekOnayliDepo } from '../../src/config/onayliDepo.js';
import { ConfigYazici } from '../../src/config/yazici.js';
import { ConfigYukleyici } from '../../src/config/yukleyici.js';
import { dbAc, type Db } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { OlayYazici } from '../../src/olayYazici.js';
import type { GitGozlemi } from '../../src/yasam/git.js';
import { GUN_MS } from '../../src/yasam/kurallar.js';
import { YasamServisi, type YasamSecenekleri } from '../../src/yasam/servis.js';
import { kurulumOnayla } from '../config/kurulum.js';

const YAML = `surum: 4
ofis: {ad: Ofis}
kurumlar:
  meanval: {ad: Kurum}
  kisisel: {ad: Kişisel}
projeler:
  lig:
    kurum: meanval
    ad: Lig
    yol: ./lig
    durum: aktif
  ekin:
    kurum: meanval
    ad: Ekin
    yol: ./ekin
    durum: aktif
`;

let dizin: string;
let db: Db;
let olaylar: OlayYazici;
let yukleyici: ConfigYukleyici;
let sec: Omit<YasamSecenekleri, 'gitOku'>;
let servis: YasamServisi | undefined;
const simdi = Date.UTC(2026, 10, 22);
const gozlem = (sonCommit: number): GitGozlemi => ({ gitYok: false, sonCommit, degisim: null });

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'yasam-yaris-'));
  db = dbAc(':memory:');
  migrationUygula(db);
  olaylar = new OlayYazici(db);
  const dosyaYolu = join(dizin, 'ofis.yaml');
  await writeFile(dosyaYolu, YAML);
  const yazici = new ConfigYazici();
  yukleyici = new ConfigYukleyici(dosyaYolu, { yazici, onayliDepo: new BellekOnayliDepo() });
  await kurulumOnayla(yukleyici);
  sec = { db, olaylar, yazici, yukleyici, dosyaYolu, simdi: () => simdi };
});

afterEach(async () => {
  await servis?.kapat();
  servis = undefined;
  olaylar.kapat();
  db.kapat();
  await rm(dizin, { force: true, recursive: true });
});

it('kabulde git okunurken proje yolu değişip onaylanırsa öneri eski kanıtla uygulanmaz', async () => {
  let yolDegistir = false;
  servis = new YasamServisi({ ...sec, gitOku: async (yol) => {
    if (yolDegistir && yol === join(dizin, 'lig')) {
      yolDegistir = false;
      await writeFile(sec.dosyaYolu, YAML.replace('yol: ./lig', 'yol: ./baska'));
      await kurulumOnayla(yukleyici);
    }
    return gozlem(yol === join(dizin, 'baska') ? simdi : simdi - 30 * GUN_MS);
  } });
  await servis.tara();
  const ipucu = (await servis.pano(false)).ipuclari.find(i => i.projeId === 'lig');
  if (!ipucu) throw new Error('Öneri oluşmadı');
  yolDegistir = true;
  expect(await servis.ipucuYanitla({ ipucuId: ipucu.id, yanit: 'kabul', durum: 'beklemede' })).toEqual({ yanitlandi: false });
  expect(yukleyici.etkinYapilandirma()?.projeler?.['lig']).toMatchObject({ yol: './baska', durum: 'aktif' });
  expect(await readFile(sec.dosyaYolu, 'utf8')).toBe(YAML.replace('yol: ./lig', 'yol: ./baska'));
  expect(db.all('SELECT id FROM project_transition')).toEqual([]);
});

it('süren tarama kabulde tazelenen git gözlemini eski okumayla ezmez', async () => {
  let ligCommit = simdi - 30 * GUN_MS;
  let engel: Promise<void> | null = null;
  let birak = (): void => undefined;
  let esamBekliyor = (): void => undefined;
  const esamOkundu = new Promise<void>((coz) => { esamBekliyor = coz; });
  servis = new YasamServisi({ ...sec, gitOku: async (yol) => {
    if (yol === join(dizin, 'ekin')) {
      if (engel) {
        esamBekliyor();
        await engel;
      }
      return gozlem(simdi);
    }
    return gozlem(ligCommit);
  } });
  await servis.tara();
  const ipucu = (await servis.pano(false)).ipuclari.find(i => i.projeId === 'lig');
  if (!ipucu) throw new Error('Öneri oluşmadı');
  engel = new Promise<void>((coz) => { birak = coz; });
  const tarama = servis.tara();
  await esamOkundu;
  ligCommit = simdi;
  expect(await servis.ipucuYanitla({ ipucuId: ipucu.id, yanit: 'kabul', durum: 'beklemede' })).toEqual({ yanitlandi: false });
  birak();
  await tarama;
  expect((await servis.pano(false)).ipuclari).toEqual([]);
});
