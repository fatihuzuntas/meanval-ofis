// Bozuk ofis.yaml sessiz kalmaz: config.yenidenYukle satır/alan/mesaj döndürür, izleyici host günlüğüne yazar.
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { configIzleyiciBaslat, configMetotlariKaydet, dosyaHatalari, hataGunlukSatiri } from '../../src/baslat/yapilandirma.js';
import { BellekOnayliDepo } from '../../src/config/onayliDepo.js';
import { ConfigYukleyici } from '../../src/config/yukleyici.js';
import type { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { kurulumOnayla } from '../config/kurulum.js';

const BU_DIZIN = dirname(fileURLToPath(import.meta.url));
const GECERLI_FIXTURE = join(BU_DIZIN, '..', 'fixtures', 'config', 'gecerli-v4.yaml');
const dizinler: string[] = [];
afterEach(async () => {
  await Promise.all(dizinler.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

async function hazirla(): Promise<{ yol: string; y: ConfigYukleyici }> {
  const dizin = await mkdtemp(join(tmpdir(), 'ofis-yh-'));
  dizinler.push(dizin);
  const yol = join(dizin, 'ofis.yaml');
  await cp(GECERLI_FIXTURE, yol);
  const y = new ConfigYukleyici(yol, { onayliDepo: new BellekOnayliDepo() });
  await kurulumOnayla(y);
  return { yol, y };
}

async function boz(yol: string): Promise<void> {
  // 52. civarındaki proje kurumunu tanımsız kuruma çevirir (şema hatası, satırlı).
  await writeFile(yol, (await readFile(yol, 'utf8')).replace('kurum: ark\n    yol', 'kurum: yok-kurum\n    yol'));
}

type Isleyici = (p: unknown) => unknown;
function sahteSunucu(): { sunucu: IpcSunucusu; metotlar: Map<string, Isleyici> } {
  const metotlar = new Map<string, Isleyici>();
  const sunucu = {
    metotKaydet: (ad: string, f: Isleyici) => { metotlar.set(ad, f); },
    kayitModu: { anlik: () => ({ acik: false, rev: 1 }) },
  } as unknown as IpcSunucusu;
  return { sunucu, metotlar };
}

describe('bozuk ofis.yaml görünür', () => {
  it('son geçerli korunurken hatalar satır ve alanla döner; günlük satırı alan kimliği taşımaz', async () => {
    const { yol, y } = await hazirla();
    await boz(yol);
    const sonuc = await y.yukle('izleyici');
    expect(sonuc.durum).toBe('gecersiz_son_korundu');
    const hatalar = dosyaHatalari(sonuc);
    expect(hatalar[0]).toMatchObject({ yol: 'projeler.ark-sso.kurum', satir: expect.any(Number) });
    const satir = hataGunlukSatiri(sonuc);
    expect(satir).toMatch(/^ofis\.yaml geçersiz, son geçerli yapılandırma korunuyor: 1 hata; satır \d+ \(projeler\)$/);
    expect(satir).not.toContain('ark-sso');
    expect(hataGunlukSatiri(await (await hazirla()).y.yukle())).toBeNull();
  });

  it('config.yenidenYukle sonucu hataları taşır, geçerli dosyada boş liste', async () => {
    const { yol, y } = await hazirla();
    const { sunucu, metotlar } = sahteSunucu();
    configMetotlariKaydet(sunucu, y, () => undefined);
    const yenidenYukle = metotlar.get('config.yenidenYukle');
    expect(await yenidenYukle?.({})).toMatchObject({ durum: 'hazir', hatalar: [] });
    await boz(yol);
    const sonuc = await yenidenYukle?.({}) as { durum: string; hatalar: { satir: number | null; yol: string }[] };
    expect(sonuc.durum).toBe('gecersiz_son_korundu');
    expect(sonuc.hatalar).toEqual([expect.objectContaining({ yol: 'projeler.ark-sso.kurum', satir: expect.any(Number) })]);
  });

  it('izleyici bozuk dosyayı host günlüğüne yazar', async () => {
    const { yol, y } = await hazirla();
    const satirlar: string[] = [];
    const durdur = configIzleyiciBaslat(y, yol, (s) => satirlar.push(s), () => undefined, 10);
    try {
      await boz(yol);
      const son = Date.now() + 5000;
      while (!satirlar.some((s) => s.startsWith('ofis.yaml geçersiz')) && Date.now() < son) {
        await new Promise((c) => setTimeout(c, 20));
      }
      expect(satirlar.find((s) => s.startsWith('ofis.yaml geçersiz'))).toMatch(/satır \d+ \(projeler\)/);
    } finally {
      durdur();
    }
  });

  it('dosya geçerliden geçersize ve geri dönünce izleyici geçişi bildirir (açık pencere uyarısı için)', async () => {
    const { yol, y } = await hazirla();
    const gecisler: boolean[] = [];
    const durdur = configIzleyiciBaslat(y, yol, () => undefined, (g) => gecisler.push(g), 10);
    const bekle = async (n: number) => {
      const son = Date.now() + 5000;
      while (gecisler.length < n && Date.now() < son) await new Promise((c) => setTimeout(c, 20));
    };
    try {
      const saglam = await readFile(yol, 'utf8');
      await boz(yol);
      await bekle(1);
      expect(gecisler.at(-1)).toBe(true);
      await writeFile(yol, saglam);
      await bekle(2);
      expect(gecisler.at(-1)).toBe(true);
    } finally {
      durdur();
    }
  });
});

describe('ret sonrası yeniden inceleme', () => {
  it('reddedilen değişiklik yeniden incelemeye açılır; yanlış özet reddedilir', async () => {
    const { yol, y } = await hazirla();
    const { sunucu, metotlar } = sahteSunucu();
    configMetotlariKaydet(sunucu, y, () => undefined);
    const yenidenYukle = metotlar.get('config.yenidenYukle');
    const kalkan = metotlar.get('config.kalkanOnayla');
    await writeFile(yol, (await readFile(yol, 'utf8')).replace('varsayilan: acik', 'varsayilan: kapali'));
    const ilk = await yenidenYukle?.({}) as { bekleyenOzet: string };
    expect(await kalkan?.({ ozet: ilk.bekleyenOzet, karar: 'ret' })).toEqual({ uygulandi: true });
    const red = await yenidenYukle?.({}) as { durum: string; bekleyenOzet: null; reddedilenOzet: string | null };
    expect(red).toMatchObject({ durum: 'reddedildi_diskte_degisiklik', bekleyenOzet: null, reddedilenOzet: ilk.bekleyenOzet });
    const yanlis = Array(4).fill('c'.repeat(16)).join('-');
    expect(await kalkan?.({ ozet: yanlis, karar: 'yeniden' })).toEqual({ uygulandi: false });
    expect(await kalkan?.({ ozet: ilk.bekleyenOzet, karar: 'yeniden' })).toEqual({ uygulandi: true });
    expect(await yenidenYukle?.({})).toMatchObject({ durum: 'onay_bekliyor', bekleyenOzet: ilk.bekleyenOzet, reddedilenOzet: null });
    expect(y.etkinYapilandirma()?.kalkan?.varsayilan).toBe('acik');
  });
});
