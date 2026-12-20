// Terminal çalışma kökü: proje realpath, kişisel konu 0700, `..` ve kök dışı sembolik bağ reddi.
import { chmod, mkdir, mkdtemp, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OfisYamlSemasi, TERMINAL_HATA_KODLARI as K, type OfisYaml } from '@ofis/contracts';
import {
  calismaKokuCoz, kisiselHedefId, kisiselKokDizini, kisiselKonuEslemesi, kisiselKonuKanonik,
} from '../../src/terminal/calismaAlani.js';

let dizin: string;
let ev: string;
beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'ofis-calisma-'));
  ev = join(dizin, 'ev');
  await mkdir(ev, { recursive: true });
});
afterEach(async () => { await rm(dizin, { recursive: true, force: true, maxRetries: 5 }); });

function yaml(ofis: Record<string, unknown> = {}, projeYolu?: string): OfisYaml {
  return OfisYamlSemasi.parse({
    surum: 4,
    ofis: { ad: 'Test', ...ofis },
    kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
    ...(projeYolu === undefined ? {} : { projeler: { site: { kurum: 'meanval', yol: projeYolu, durum: 'aktif' } } }),
  });
}

const ayar = (veri: OfisYaml | null, uid?: number): { veri: OfisYaml | null; ofisYamlYolu: string; ev: string; uid?: number } =>
  ({ veri, ofisYamlYolu: join(dizin, 'yaml', 'ofis.yaml'), ev, ...(uid === undefined ? {} : { uid }) });

async function kod(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as { kod?: string }).kod ?? 'kodsuz';
  }
  return 'hata-yok';
}

describe('calismaKokuCoz: kişisel', () => {
  it('varsayılan kök ~/Documents/Kisisel; konu 0700 açılır, gerçek yol döner', async () => {
    const yol = await calismaKokuCoz({ tur: 'kisisel', konu: 'is-basvurusu' }, ayar(yaml()));
    expect(yol).toBe(await realpath(join(ev, 'Documents', 'Kisisel', 'is-basvurusu')));
    expect((await stat(yol)).mode & 0o777).toBe(0o700);
    // İkinci çağrı aynı klasörü verir.
    expect(await calismaKokuCoz({ tur: 'kisisel', konu: 'is-basvurusu' }, ayar(yaml()))).toBe(yol);
  });

  it('ofis.kisiselKoku ~/ ile genişler', async () => {
    const v = yaml({ kisiselKoku: '~/Ozel' });
    expect(kisiselKokDizini(v, ev)).toBe(join(ev, 'Ozel'));
    const yol = await calismaKokuCoz({ tur: 'kisisel', konu: 'cv' }, ayar(v));
    expect(yol).toBe(await realpath(join(ev, 'Ozel', 'cv')));
  });

  it('göreli kişisel kök reddedilir', async () => {
    expect(await kod(calismaKokuCoz({ tur: 'kisisel', konu: 'cv' }, ayar(yaml({ kisiselKoku: 'Ozel' }))))).toBe(K.hedefGecersiz);
  });

  it('`..`, `/`, nokta ve boş konu reddedilir, kök dışına klasör açılmaz', async () => {
    for (const konu of ['..', '.', '../kacis', 'a/b', 'a.b', '', 'x'.repeat(121)]) {
      expect(await kod(calismaKokuCoz({ tur: 'kisisel', konu }, ayar(yaml())))).toBe(K.hedefGecersiz);
    }
    await expect(stat(join(ev, 'Documents', 'kacis'))).rejects.toThrow();
  });

  it('kök dışına giden sembolik bağ reddedilir', async () => {
    const kok = join(ev, 'Documents', 'Kisisel');
    const dis = join(dizin, 'dis');
    await mkdir(kok, { recursive: true });
    await mkdir(dis);
    await symlink(dis, join(kok, 'kacis'));
    expect(await kod(calismaKokuCoz({ tur: 'kisisel', konu: 'kacis' }, ayar(yaml())))).toBe(K.hedefGecersiz);
  });

  it('kök içinde kalan sembolik bağ ve sembolik bağlı kök kabul edilir', async () => {
    const gercekKok = join(dizin, 'gercek-kok');
    await mkdir(join(gercekKok, 'asil'), { recursive: true });
    await mkdir(join(ev, 'Documents'), { recursive: true });
    await symlink(gercekKok, join(ev, 'Documents', 'Kisisel'));
    await symlink(join(gercekKok, 'asil'), join(gercekKok, 'takma'));
    const yol = await calismaKokuCoz({ tur: 'kisisel', konu: 'takma' }, ayar(yaml()));
    expect(yol).toBe(await realpath(join(gercekKok, 'asil')));
  });

  it('var olan geniş izinli kök ve konu klasörü 0700\'e daraltılır', async () => {
    const kok = join(ev, 'Documents', 'Kisisel');
    await mkdir(join(kok, 'cv'), { recursive: true });
    await chmod(kok, 0o755);
    await chmod(join(kok, 'cv'), 0o777);
    const yol = await calismaKokuCoz({ tur: 'kisisel', konu: 'cv' }, ayar(yaml()));
    expect((await stat(yol)).mode & 0o777).toBe(0o700);
    expect((await stat(kok)).mode & 0o777).toBe(0o700);
  });

  it('başka kullanıcıya ait kök ya da konu klasörü hedef_gecersiz; izinlere dokunulmaz', async () => {
    const kok = join(ev, 'Documents', 'Kisisel');
    await mkdir(join(kok, 'cv'), { recursive: true });
    await chmod(kok, 0o755);
    const baskaUid = (process.getuid?.() ?? 0) + 1;
    expect(await kod(calismaKokuCoz({ tur: 'kisisel', konu: 'cv' }, ayar(yaml(), baskaUid)))).toBe(K.hedefGecersiz);
    expect((await stat(kok)).mode & 0o777).toBe(0o755);
  });

  it('opak konu kimliği diskteki klasör adlarından geri eşlenir', async () => {
    const kok = join(ev, 'Documents', 'Kisisel');
    expect(kisiselKonuEslemesi(yaml(), ev).size).toBe(0);
    await mkdir(join(kok, 'saglik'), { recursive: true });
    await mkdir(join(kok, 'gecersiz.ad'));
    await writeFile(join(kok, 'dosya'), 'x');
    expect(kisiselHedefId('saglik')).toMatch(/^k_[0-9a-f]{16}$/);
    expect(kisiselHedefId('saglik')).not.toContain('saglik');
    expect([...kisiselKonuEslemesi(yaml(), ev)]).toEqual([[kisiselHedefId('saglik'), 'saglik']]);
  });

  it('büyük/küçük harf farklı konu diskteki klasör adına kanonikleşir (bosluk-15)', async () => {
    const kok = join(ev, 'Documents', 'Kisisel');
    // Kök yoksa konu aynen.
    expect(kisiselKonuKanonik('Is', yaml(), ev)).toBe('Is');
    await mkdir(join(kok, 'is'), { recursive: true });
    await mkdir(join(dizin, 'hedef'));
    await symlink(join(dizin, 'hedef'), join(kok, 'Bagli'));
    await writeFile(join(kok, 'Dosya'), 'x');
    expect(kisiselKonuKanonik('Is', yaml(), ev)).toBe('is');
    expect(kisiselKonuKanonik('IS', yaml(), ev)).toBe('is');
    expect(kisiselKonuKanonik('is', yaml(), ev)).toBe('is');
    expect(kisiselKonuKanonik('bagli', yaml(), ev)).toBe('Bagli');
    // Eşleşme yoksa (dosya klasör sayılmaz) ya da konu geçersizse aynen döner.
    expect(kisiselKonuKanonik('dosya', yaml(), ev)).toBe('dosya');
    expect(kisiselKonuKanonik('Yeni', yaml(), ev)).toBe('Yeni');
    expect(kisiselKonuKanonik('../is', yaml(), ev)).toBe('../is');
    expect(kisiselKonuKanonik('Is', yaml({ kisiselKoku: 'goreli' }), ev)).toBe('Is');
    // Kanonik ad geri eşlemeyle aynı opak kimliği üretir.
    const kanonik = kisiselKonuKanonik('Is', yaml(), ev);
    expect(kisiselKonuEslemesi(yaml(), ev).get(kisiselHedefId(kanonik))).toBe('is');
  });

  it('konu yolu dosyaysa reddedilir', async () => {
    const kok = join(ev, 'Documents', 'Kisisel');
    await mkdir(kok, { recursive: true });
    await writeFile(join(kok, 'dosya'), 'x');
    expect(await kod(calismaKokuCoz({ tur: 'kisisel', konu: 'dosya' }, ayar(yaml())))).toBe(K.hedefGecersiz);
  });
});

describe('calismaKokuCoz: proje', () => {
  it('kayıtlı proje klasörünün gerçek yolu', async () => {
    const proje = join(dizin, 'proje');
    await mkdir(proje);
    const yol = await calismaKokuCoz({ tur: 'proje', projeId: 'site', ad: 'Site' }, ayar(yaml({}, proje)));
    expect(yol).toBe(await realpath(proje));
  });

  it('klasör yoksa, proje kayıtsızsa ya da yapılandırma yoksa hedef_gecersiz', async () => {
    const yok = join(dizin, 'yok');
    expect(await kod(calismaKokuCoz({ tur: 'proje', projeId: 'site', ad: 'Site' }, ayar(yaml({}, yok))))).toBe(K.hedefGecersiz);
    expect(await kod(calismaKokuCoz({ tur: 'proje', projeId: 'baska', ad: 'B' }, ayar(yaml({}, yok))))).toBe(K.hedefGecersiz);
    expect(await kod(calismaKokuCoz({ tur: 'proje', projeId: 'site', ad: 'Site' }, ayar(null)))).toBe(K.hedefGecersiz);
  });
});
