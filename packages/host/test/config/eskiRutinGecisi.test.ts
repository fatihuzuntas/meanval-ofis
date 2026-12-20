// Geçiş: eski host'un onayladığı, projeli rol çalışanına bağlı rutin içeren ofis.yaml yeniden açılışta
// bütünüyle geçersiz sayılmaz. Diğer ayarlar yüklenir; uyumsuz rutin devre dışı görünür ve uyarı yazılır.
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { RUTIN_HATA_KODLARI } from '@ofis/contracts';
import { dbAc } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { DosyaOnayliDepo, ONAYLI_YAPILANDIRMA_DOSYASI } from '../../src/config/onayliDepo.js';
import { ConfigYukleyici } from '../../src/config/yukleyici.js';
import { icerikOzetiHesapla } from '../../src/config/yazici.js';
import { RutinServisi } from '../../src/rutinler/servis.js';
import { testOnayAnahtariAl } from './kurulum.js';

const BU_DIZIN = dirname(fileURLToPath(import.meta.url));
const ESKI_FIXTURE = join(BU_DIZIN, '..', 'fixtures', 'config', 'eski-projeli-rutin.yaml');
const DK = 60_000;
const GUN0 = Date.parse('2026-11-23T05:30:00Z'); // 08:30 İstanbul

const dizinler: string[] = [];
afterEach(async () => {
  await Promise.all(dizinler.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe('eski onaylı yapılandırma: projeli rol çalışanına bağlı rutin', () => {
  it('yeniden açılışta diğer ayarlar yüklenir; uyumsuz rutin devre dışı ve uyarılı, tetik görev açmaz', async () => {
    const dizin = await mkdtemp(join(tmpdir(), 'ofis-eski-rutin-'));
    dizinler.push(dizin);
    const yol = join(dizin, 'ofis.yaml');
    const veriDizini = join(dizin, 'calisma');
    await cp(ESKI_FIXTURE, yol);
    // Eski host bu içeriği onaylayıp kalıcı kayda yazmıştı.
    const icerik = await readFile(yol, 'utf8');
    new DosyaOnayliDepo(join(veriDizini, ONAYLI_YAPILANDIRMA_DOSYASI), testOnayAnahtariAl)
      .yaz({ ozet: icerikOzetiHesapla(icerik), icerik });

    const yukleyici = new ConfigYukleyici(yol, { veriDizini, onayAnahtariAl: testOnayAnahtariAl });
    const sonuc = await yukleyici.yukle('acilis');
    expect(sonuc.durum).toBe('hazir');
    const veri = yukleyici.etkinYapilandirma();
    expect(veri?.ofis.ad).toBe('Meanval Ofis');
    expect(veri?.projeler?.['ark-sso']?.kurum).toBe('ark');
    expect(veri?.calisanlar?.map((c) => c.id)).toEqual(['planlayici']);
    expect(veri?.rutinler?.map((r) => r.id)).toEqual(['haftalik-plan', 'gunluk-plan', 'sso-bakim']);

    const db = dbAc(':memory:');
    migrationUygula(db);
    const baslatilan: string[] = [];
    const loglar: string[] = [];
    let saat = GUN0 - DK;
    const servis = new RutinServisi({
      db, etkin: () => veri, olayYaz: () => undefined, saat: () => saat, log: (s) => loglar.push(s),
      baslat: (g) => {
        baslatilan.push(g.rutinId);
        return Promise.resolve({ gorevId: `g-${g.rutinId}` });
      },
    });
    const kartlar = servis.liste().rutinler;
    expect(kartlar.find((r) => r.rutinId === 'gunluk-plan')).toMatchObject({ etkin: false, sonraki: null });
    expect(kartlar.find((r) => r.rutinId === 'haftalik-plan')).toMatchObject({ etkin: false });
    expect(kartlar.find((r) => r.rutinId === 'sso-bakim')).toMatchObject({ etkin: true });

    await servis.tik({ simdi: saat });
    saat = GUN0 + 30_000;
    await servis.tik({ simdi: saat });
    expect(baslatilan).toEqual([]);
    expect(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM routine_fire WHERE routine_id = 'gunluk-plan'")?.n).toBe(0);
    await expect(servis.calistir({ rutinId: 'gunluk-plan', zaman: GUN0 })).rejects.toMatchObject({ kod: RUTIN_HATA_KODLARI.rutinKapali });
    // Uyarı rutin başına bir kez yazılır.
    expect(loglar.filter((s) => s.includes('gunluk-plan'))).toHaveLength(1);
    db.kapat();
  });
});
