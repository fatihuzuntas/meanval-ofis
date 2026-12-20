// D7 sahne.ts:56/62 ve projeler.ts:19: sahne, pano/M9 ile aynı Git remote eşleşmesini süreç
// başlatmadan (`.git/config`) kullanır; kurumu belirlenmemiş uzak depo "Atanmamış" kanadında kalır;
// ÇALIŞTIR göreli proje yolunu YAML konumuna göre çözer.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { OfisYamlSemasi } from '@ofis/contracts';
import { projeCozucu } from '../../src/baslat/projeler.js';
import { dosyadanRemoteOku, SAHNE_ATANMAMIS_KURUM, sahneYerlesimi } from '../../src/baslat/sahne.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { dbAc } from '../../src/db.js';
import { EnvanterDeposu } from '../../src/github/depo.js';
import { migrationUygula } from '../../src/migrations/index.js';

const kok = mkdtempSync(join(tmpdir(), 'sahne-uzl-'));
afterAll(() => rmSync(kok, { recursive: true, force: true }));

function depo(ad: string, url: string): string {
  const yol = join(kok, ad);
  mkdirSync(yol, { recursive: true });
  execFileSync('git', ['init', '-q', yol], { env: { PATH: process.env['PATH'], GIT_CONFIG_NOSYSTEM: '1', HOME: kok } });
  execFileSync('git', ['-C', yol, 'remote', 'add', 'origin', url], { env: { PATH: process.env['PATH'], GIT_CONFIG_NOSYSTEM: '1', HOME: kok } });
  return yol;
}

it('dosyadanRemoteOku origin adresini git çalıştırmadan okur; git dışı dizinde null', async () => {
  const yol = depo('okuma', 'git@github.com:Org/Okuma.git');
  writeFileSync(join(yol, '.git', 'config'), `${'[remote "upstream"]\n\turl = https://github.com/baska/x.git\n'}`, { flag: 'a' });
  expect(await dosyadanRemoteOku(yol)).toBe('git@github.com:Org/Okuma.git');
  expect(await dosyadanRemoteOku(kok)).toBeNull();
});

it('YAML yerel yollu proje sahnede uzak kopya olarak tekrarlanmaz; kurumsuz uzak depo Atanmamış kalır', async () => {
  const yerel = depo('site', 'https://github.com/org/site.git');
  const yamlYolu = join(kok, 'ofis.yaml');
  const yaml = OfisYamlSemasi.parse({
    surum: 4, ofis: { ad: 'T' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
    projeler: { site: { kurum: 'meanval', yol: yerel, durum: 'aktif' } },
  });
  const db = dbAc(':memory:');
  migrationUygula(db);
  const envanter = new EnvanterDeposu(db);
  const pushedAt = new Date().toISOString();
  envanter.tohumIceAktar([
    { fullName: 'org/site', roles: ['owner'], suggestedState: 'aktif', pushedAt },
    { fullName: 'yabanci/depo', roles: ['collaborator'], suggestedState: 'aktif', pushedAt },
  ], Date.now());
  const sonuc = await sahneYerlesimi({
    sunucu: { metotKaydet: () => undefined, kayitModu: { acik: false } } as never,
    db, etkin: () => yaml, ofisYamlYolu: yamlYolu, envanterDeposu: () => envanter,
  });
  const uzaklar = sonuc.girdi.projeler.filter((p) => p.uzak === true);
  expect(uzaklar).toHaveLength(1);
  expect(uzaklar[0]?.kurum).toBe(SAHNE_ATANMAMIS_KURUM);
  expect(sonuc.girdi.kurumlar.map((k) => k.id)).toEqual(['meanval', 'kisisel', SAHNE_ATANMAMIS_KURUM]);
  expect(sonuc.girdi.kurumlar.at(-1)?.ad).toBe('Atanmamış');
  db.kapat();
});

it('sahne YAML alanlarını taşır; istek sürerken kayıt modu açılırsa amblem alanı düşer', async () => {
  const yaml = OfisYamlSemasi.parse({
    surum: 4, ofis: { ad: 'T' },
    kurumlar: { meanval: { ad: 'Meanval', prestijli: true, amblem: 'ark' }, kisisel: { ad: 'Kişisel' } },
    odalar: [{ id: 'proje', ad: 'Proje Odası', tur: 'ortak-proje' }],
  });
  const db = dbAc(':memory:');
  try {
    migrationUygula(db);
    const kayitModu = new KayitModu();
    const kurulum = {
      sunucu: { metotKaydet: () => undefined, kayitModu },
      db, etkin: () => yaml, ofisYamlYolu: join(kok, 'ofis.yaml'), envanterDeposu: () => new EnvanterDeposu(db),
    };
    const normal = await sahneYerlesimi(kurulum);
    expect(normal.kayitModu).toBe(false);
    expect(normal.girdi.kurumlar).toStrictEqual([
      { id: 'meanval', ad: 'Meanval', prestijli: true, amblem: 'ark' }, { id: 'kisisel', ad: 'Kişisel' },
    ]);
    expect(normal.girdi.odalar.at(-1)).toStrictEqual({ id: 'proje', ad: 'Proje Odası', tur: 'ortak-proje' });

    const sonuc = sahneYerlesimi(kurulum);
    kayitModu.ayarla(true);
    const sahne = await sonuc;
    expect(sahne.kayitModu).toBe(true);
    expect(sahne.girdi.kurumlar).toStrictEqual([{ id: 'meanval', ad: 'Meanval', prestijli: true }]);
    expect(sahne.girdi.odalar).toStrictEqual(normal.girdi.odalar);
  } finally {
    db.kapat();
  }
});

it('ÇALIŞTIR göreli proje yolunu ofis.yaml konumuna göre çözer', () => {
  const yaml = OfisYamlSemasi.parse({
    surum: 4, ofis: { ad: 'T' }, kurumlar: { meanval: { ad: 'M' }, kisisel: { ad: 'K' } },
    projeler: { site: { kurum: 'meanval', yol: './projeler/site' } },
  });
  expect(projeCozucu(() => yaml, join(kok, 'ayar', 'ofis.yaml'))('site')?.kok).toBe(join(kok, 'ayar', 'projeler', 'site'));
  expect(projeCozucu(() => yaml)('site')).toBeNull();
});
