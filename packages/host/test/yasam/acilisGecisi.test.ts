// Açılış: kapalıyken YAML'da değişen durum son kayıtlı geçişle karşılaştırılıp 'yaml' geçişi olarak yazılır.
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
import { bekleyenGecisOku, bekleyenGecisYaz } from '../../src/yasam/depo.js';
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
`;

let dizin: string;
let db: Db;
let olaylar: OlayYazici;
let yukleyici: ConfigYukleyici;
let sec: YasamSecenekleri;
let servis: YasamServisi | undefined;
let simdi = Date.UTC(2026, 10, 1);
let sonCommit = 0;

interface GecisSatiri { from_status: string; to_status: string; source: string }
const gecisler = () => db.all<GecisSatiri>('SELECT from_status, to_status, source FROM project_transition ORDER BY id');
const durumOlaylari = () => db.all<{ id: number }>("SELECT id FROM event WHERE type = 'proje.durum'");

async function yamlDurumu(durum: string): Promise<void> {
  const metin = await readFile(sec.dosyaYolu, 'utf8');
  await writeFile(sec.dosyaYolu, metin.replace(/durum: \w+/, `durum: ${durum}`));
  // Durum değişikliği onaysız yüklenir.
  expect((await yukleyici.yukle()).durum).toBe('hazir');
}

async function yenidenAc(): Promise<YasamServisi> {
  await servis?.kapat();
  servis = new YasamServisi(sec);
  return servis;
}

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'yasam-acilis-'));
  db = dbAc(':memory:');
  migrationUygula(db);
  olaylar = new OlayYazici(db);
  const dosyaYolu = join(dizin, 'ofis.yaml');
  await writeFile(dosyaYolu, YAML);
  const yazici = new ConfigYazici();
  yukleyici = new ConfigYukleyici(dosyaYolu, { yazici, onayliDepo: new BellekOnayliDepo() });
  await kurulumOnayla(yukleyici);
  simdi = Date.UTC(2026, 10, 1);
  sonCommit = simdi - 100 * GUN_MS;
  sec = {
    db, olaylar, yazici, yukleyici, dosyaYolu, simdi: () => simdi,
    gitOku: async () => ({ gitYok: false, sonCommit, degisim: null }),
  };
});

afterEach(async () => {
  await servis?.kapat();
  servis = undefined;
  olaylar.kapat();
  db.kapat();
  await rm(dizin, { force: true, recursive: true });
});

it('ilk kurulumda geçmişsiz proje için satır yazılmaz', async () => {
  await yenidenAc();
  await yenidenAc();
  expect(gecisler()).toEqual([]);
  expect(durumOlaylari()).toEqual([]);
});

it('kapalıyken aktife alınan proje yaml geçişi alır, eski arşiv reddi salona önerisini engellemez', async () => {
  const ilk = await yenidenAc();
  await ilk.durumDegistir({ projeId: 'lig', durum: 'beklemede' });
  simdi += GUN_MS;
  await ilk.tara();
  const arsiv = (await ilk.pano(false)).ipuclari.find(i => i.projeId === 'lig');
  expect(arsiv?.kural).toBe('arsive');
  if (!arsiv) throw new Error('Arşiv önerisi oluşmadı');
  expect(await ilk.ipucuYanitla({ ipucuId: arsiv.id, yanit: 'sorma' })).toEqual({ yanitlandi: true });
  await ilk.kapat();

  // Uygulama kapalıyken YAML elle aktife alınır.
  await yamlDurumu('aktif');
  simdi += GUN_MS;
  sonCommit = simdi - 30 * GUN_MS;
  const ikinci = await yenidenAc();
  expect(gecisler()).toEqual([
    { from_status: 'aktif', to_status: 'beklemede', source: 'kullanici' },
    { from_status: 'beklemede', to_status: 'aktif', source: 'yaml' },
  ]);
  expect(durumOlaylari()).toHaveLength(2);
  // Yeniden etkinleşen proje salon eşiği (14 gün) kadar rahat bırakılır.
  simdi += 15 * GUN_MS;
  await ikinci.tara();
  expect((await ikinci.pano(false)).ipuclari.map(i => [i.projeId, i.kural])).toEqual([['lig', 'salona']]);

  // Üçüncü açılışta fark yok: ek satır oluşmaz.
  await yenidenAc();
  expect(gecisler()).toHaveLength(2);
  expect(durumOlaylari()).toHaveLength(2);
});

it('kurtarılan bekleyen geçiş yanına ek yaml satırı yazılmaz', async () => {
  await yenidenAc();
  await servis?.kapat();
  // YAML yazıldı, SQLite kaydı kesildi.
  bekleyenGecisYaz(db, { projeId: 'lig', onceki: 'aktif', durum: 'beklemede', kaynak: 'kullanici', zaman: simdi });
  await yamlDurumu('beklemede');
  simdi += GUN_MS;
  await yenidenAc();
  expect(bekleyenGecisOku(db)).toBeNull();
  expect(gecisler()).toEqual([{ from_status: 'aktif', to_status: 'beklemede', source: 'kullanici' }]);
  await yenidenAc();
  expect(gecisler()).toHaveLength(1);
  expect(durumOlaylari()).toHaveLength(1);
});
