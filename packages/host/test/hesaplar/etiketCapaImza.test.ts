// Etiket yazımı YAML çapasını paylaşan diğer hesaba sızmaz; bağlantı testi sonucu kimlik+sağlayıcı+klasöre bağlıdır.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OfisYamlSemasi, type OfisYaml } from '@ofis/contracts';
import { BellekOnayliDepo } from '../../src/config/onayliDepo.js';
import { ConfigYazici } from '../../src/config/yazici.js';
import { ConfigYukleyici } from '../../src/config/yukleyici.js';
import { HesapServisi } from '../../src/hesaplar/index.js';
import type { OfisYamlBagi } from '../../src/showcase/bag.js';
import { kurulumOnayla } from '../config/kurulum.js';

const BAS = `surum: 4
ofis: { ad: Test }
kurumlar:
  meanval: { ad: Meanval }
  kisisel: { ad: Kişisel }
`;
// kalkan: kapali kurulum onayı ister (onaylı özet olmadan yazım reddedilir).
const CALISAN = `odalar:
  - { id: beyin, ad: Beyin }
calisanlar:
  - { id: yazar, oda: beyin, rol: Yazar, saglayici: claude, model: sonnet, hesap: claude-ana, kalkan: kapali }
`;
const CAPALI = `${BAS}${CALISAN}hesaplar:
  - id: claude-ana
    saglayici: claude
    etiket: &ortak Ortak
    home: varsayilan
  - id: codex-ana
    saglayici: codex
    etiket: *ortak
    home: varsayilan
`;

let dizin: string;

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'hesap-capa-'));
});
afterEach(async () => {
  await rm(dizin, { recursive: true, force: true });
});

async function gercekBag(yaml: string): Promise<{ bag: OfisYamlBagi; yukleyici: ConfigYukleyici; yol: string }> {
  const yol = join(dizin, 'ofis.yaml');
  await writeFile(yol, yaml);
  const yazici = new ConfigYazici();
  const yukleyici = new ConfigYukleyici(yol, { yazici, onayliDepo: new BellekOnayliDepo() });
  await kurulumOnayla(yukleyici);
  const bag: OfisYamlBagi = {
    dosyaYolu: yol, yazici, etkinYapilandirma: () => yukleyici.etkinYapilandirma(), onayliOzetAl: () => yukleyici.onayliOzetDegeri(),
  };
  return { bag, yukleyici, yol };
}

describe('etiket ve YAML çapası', () => {
  it('çapayı taşıyan hesabın etiketi değişince takma adlı hesap eski değeri korur', async () => {
    const { bag, yukleyici, yol } = await gercekBag(CAPALI);
    const etiket = (id: string) => yukleyici.etkinYapilandirma()?.hesaplar?.find((h) => h.id === id)?.etiket;
    expect(etiket('codex-ana')).toBe('Ortak');
    const servis = new HesapServisi({ veriDizini: join(dizin, 'veri'), ev: dizin, bag, ikili: () => null });
    try {
      await servis.etiketDuzenle({ hesapId: 'claude-ana', etiket: 'Yeni' });
      expect((await yukleyici.yukle()).durum).toBe('hazir');
      expect(etiket('claude-ana')).toBe('Yeni');
      expect(etiket('codex-ana')).toBe('Ortak');
      expect(await readFile(yol, 'utf8')).not.toContain('*ortak');
    } finally {
      servis.durdur();
    }
  });

  it('çapalı etiket kaldırılınca takma adlı hesap değerini korur', async () => {
    const { bag, yukleyici } = await gercekBag(CAPALI);
    const servis = new HesapServisi({ veriDizini: join(dizin, 'veri'), ev: dizin, bag, ikili: () => null });
    try {
      await servis.etiketDuzenle({ hesapId: 'claude-ana', etiket: '' });
      expect((await yukleyici.yukle()).durum).toBe('hazir');
      const hesaplar = yukleyici.etkinYapilandirma()?.hesaplar ?? [];
      expect(hesaplar.find((h) => h.id === 'claude-ana')?.etiket).toBeUndefined();
      expect(hesaplar.find((h) => h.id === 'codex-ana')?.etiket).toBe('Ortak');
    } finally {
      servis.durdur();
    }
  });
});

describe('bağlantı testi imzası', () => {
  const yapilandir = (saglayici: 'claude' | 'codex', home = 'varsayilan'): OfisYaml => OfisYamlSemasi.parse({
    surum: 4, ofis: { ad: 'Test' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
    hesaplar: [{ id: 'ana', saglayici, home }],
  });

  it('aynı kimlik başka sağlayıcıya ya da klasöre geçince eski test sonucu dönmez', async () => {
    let aktif = yapilandir('claude');
    const bag = {
      dosyaYolu: join(dizin, 'yok.yaml'), yazici: new ConfigYazici(), etkinYapilandirma: () => aktif, onayliOzetAl: () => 'ozet',
    } satisfies OfisYamlBagi;
    const servis = new HesapServisi({
      veriDizini: join(dizin, 'veri'), ev: dizin, bag, ikili: (s) => `/opt/sahte/${s}`,
      komut: () => Promise.resolve({ kod: 0, cikti: '' }),
    });
    try {
      const test = await servis.baglantiTest({ hesapId: 'ana' });
      expect(test).toMatchObject({ saglayici: 'claude', durum: 'bagli' });
      expect(servis.liste().hesaplar[0]?.baglanti).toEqual(test);
      aktif = yapilandir('codex');
      expect(servis.liste().hesaplar[0]).toMatchObject({ saglayici: 'codex', baglanti: null });
      aktif = yapilandir('claude', '~/baska');
      expect(servis.liste().hesaplar[0]?.baglanti).toBeNull();
      aktif = yapilandir('claude');
      expect(servis.liste().hesaplar[0]?.baglanti).toEqual(test);
    } finally {
      servis.durdur();
    }
  });
});
