// Sahne sahibi (`ofis.sahip`) ve `sahne.amblem`: kayıt modunda ikisi de gönderilmez; amblem yalnız
// `<ofis.yaml dizini>/amblemler/<anahtar>.png` düz dosyasından, sınır içinde ve PNG ise okunur.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SAHNE_AMBLEM_EN_BUYUK, SahneAmblemSonucuSemasi, type OfisYaml } from '@ofis/contracts';
import { sahneAmblemi } from '../../src/baslat/amblem.js';
import { sahneMetotlariKaydet, sahneYerlesimi } from '../../src/baslat/sahne.js';
import { dbAc } from '../../src/db.js';
import { EnvanterDeposu } from '../../src/github/depo.js';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { migrationUygula } from '../../src/migrations/index.js';

const SAHIP = 'Örnek Kişi';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('ornek-govde')]);

let kok: string;
beforeEach(() => { kok = mkdtempSync(join(tmpdir(), 'amblem-')); });
afterEach(() => { rmSync(kok, { recursive: true, force: true }); });

function yaml(sahip?: string): OfisYaml {
  return {
    surum: 4, ofis: { ad: 'T', ...(sahip === undefined ? {} : { sahip: { ad: sahip } }) },
    kurumlar: { meanval: { ad: 'Meanval' } },
  } as OfisYaml;
}

async function sahne(kayit: boolean, sahip?: string) {
  const db = dbAc(':memory:');
  try {
    migrationUygula(db);
    const y = yaml(sahip);
    return await sahneYerlesimi({
      sunucu: { metotKaydet: () => undefined, kayitModu: { acik: kayit } } as never,
      db, etkin: () => y, ofisYamlYolu: join(kok, 'ofis.yaml'), envanterDeposu: () => new EnvanterDeposu(db),
    });
  } finally {
    db.kapat();
  }
}

const amblem = (anahtar: unknown, kayit = false) =>
  sahneAmblemi({ sunucu: { kayitModu: { acik: kayit } }, ofisYamlYolu: join(kok, 'ofis.yaml') }, { anahtar });

function amblemYaz(ad: string, icerik: Buffer): void {
  mkdirSync(join(kok, 'amblemler'), { recursive: true });
  writeFileSync(join(kok, 'amblemler', ad), icerik);
}

describe('sahne sahibi', () => {
  it('normal modda ofis.sahip.ad gönderilir; yoksa alan yok', async () => {
    expect((await sahne(false, SAHIP)).sahip).toEqual({ ad: SAHIP });
    expect(await sahne(false)).not.toHaveProperty('sahip');
  });

  it('kayıt modunda sahip adı gövdeye hiç girmez', async () => {
    const s = await sahne(true, SAHIP);
    expect(s).not.toHaveProperty('sahip');
    expect(JSON.stringify(s)).not.toContain(SAHIP);
  });
});

describe('sahne.amblem', () => {
  it('yalnız ui rolüyle kaydedilir', () => {
    const kayitlar = new Map<string, unknown>();
    sahneMetotlariKaydet({
      sunucu: { metotKaydet: (ad: string, _i: unknown, s: unknown) => { kayitlar.set(ad, s); }, kayitModu: { acik: false } } as never,
      db: {} as never, etkin: () => null, ofisYamlYolu: join(kok, 'ofis.yaml'), envanterDeposu: () => ({}) as never,
    });
    expect(kayitlar.get('sahne.amblem')).toEqual({ roller: ['ui'] });
  });

  it('PNG dosyasını base64 döner; dosya yoksa null', async () => {
    amblemYaz('ornek-kurum.png', PNG);
    const s = SahneAmblemSonucuSemasi.parse(await amblem('ornek-kurum'));
    expect(Buffer.from(s.png ?? '', 'base64')).toEqual(PNG);
    expect(await amblem('acme-site')).toEqual({ png: null });
  });

  it('kayıt modunda dosya varken de null', async () => {
    amblemYaz('ornek-kurum.png', PNG);
    expect(await amblem('ornek-kurum', true)).toEqual({ png: null });
  });

  it('geçersiz anahtar (yol geçişi) gecersiz_istek', async () => {
    for (const anahtar of ['../ofis', 'a/b', '', undefined]) {
      await expect(amblem(anahtar)).rejects.toBeInstanceOf(IpcHatasi);
    }
  });

  it('sembolik bağ dosya ya da dizin, büyük dosya ve PNG olmayan içerik null', async () => {
    const dis = join(kok, 'dis.png');
    writeFileSync(dis, PNG);
    amblemYaz('buyuk.png', Buffer.concat([PNG, Buffer.alloc(SAHNE_AMBLEM_EN_BUYUK)]));
    amblemYaz('metin.png', Buffer.from('png değil'));
    symlinkSync(dis, join(kok, 'amblemler', 'bag.png'));
    for (const anahtar of ['buyuk', 'metin', 'bag']) expect(await amblem(anahtar)).toEqual({ png: null });

    rmSync(join(kok, 'amblemler'), { recursive: true });
    const gercekDizin = join(kok, 'gercek');
    mkdirSync(gercekDizin);
    writeFileSync(join(gercekDizin, 'ornek-kurum.png'), PNG);
    symlinkSync(gercekDizin, join(kok, 'amblemler'));
    expect(await amblem('ornek-kurum')).toEqual({ png: null });
  });
});
