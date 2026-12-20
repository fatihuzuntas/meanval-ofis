import { OfisYamlSemasi, type OfisYaml } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KesifTasiyiciGirdisi, KesifTasiyiciYaniti } from '../../src/ag/kesifKapisi.js';
import { kesifKur } from '../../src/baslat/kesif.js';
import type { Db } from '../../src/db.js';
import { dbKur, rdapYaniti, sahteDns, SIMDI } from '../kesif/ortak.js';

let db: Db;
beforeEach(() => { db = dbKur(); });
afterEach(() => {
  vi.useRealTimers();
  db.kapat();
});

function kur(tasiyici: (g: KesifTasiyiciGirdisi) => Promise<KesifTasiyiciYaniti>, ek: { ilkTaramaMs?: number; kapanisBeklemeMs?: number } = {}) {
  const saat = { simdi: SIMDI };
  const istekler: string[] = [];
  const katman = kesifKur({
    sunucu: { kayitModu: { acik: false }, metotKaydet: () => undefined },
    db, etkin: () => null, yazici: { yaz: () => undefined }, coolify: () => [],
    dikis: {
      saat: () => saat.simdi,
      ...(ek.kapanisBeklemeMs === undefined ? {} : { kapanisBeklemeMs: ek.kapanisBeklemeMs }),
      kesif: {
        cozumle: async () => ['93.184.216.34'], dns: sahteDns, bekle: async () => undefined,
        tasiyici: (g) => { istekler.push(g.url.href); return tasiyici(g); },
        ...(ek.ilkTaramaMs === undefined ? {} : { ilkTaramaMs: ek.ilkTaramaMs }),
      },
    },
  });
  return { katman, saat, istekler };
}

const tamam = async (): Promise<KesifTasiyiciYaniti> => ({
  durum: 200, konum: null, retryAfter: null, govde: new TextEncoder().encode(JSON.stringify(rdapYaniti('2027-06-01T00:00:00Z', 'Örnek Kayıt', 'atlas.com'))),
});

describe('keşif tiki', () => {
  it('ilk 2 dk aday olsa da ağ yok; sonra vadesi gelen alanı tarar', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { katman, saat, istekler } = kur(tamam);
    katman.servis.depo.elleEkle('atlas.com', SIMDI);
    const durdur = katman.tikBaslat();
    await vi.advanceTimersByTimeAsync(0);
    saat.simdi += 60_000;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(istekler).toEqual([]);
    expect(katman.servis.taraniyor).toBe(false);
    saat.simdi += 60_000;
    await vi.advanceTimersByTimeAsync(60_000);
    while (katman.servis.suren !== null) await katman.servis.suren;
    expect(istekler).toEqual(['https://rdap.verisign.com/com/v1/domain/atlas.com']);
    expect(katman.servis.liste().alanlar[0]?.sicil).toMatchObject({ durum: 'tamam', bitisGun: '2027-06-01' });
    // Vadesi gelmemiş alan sonraki tikte yeniden taranmaz.
    saat.simdi += 60_000;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(istekler).toHaveLength(1);
    await durdur();
  });

  it('kapanışta süren tarama iptal edilir', async () => {
    const { katman, istekler } = kur(
      (g) => new Promise((_coz, reddet) => { g.sinyal.addEventListener('abort', () => reddet(new Error('iptal')), { once: true }); }),
      { ilkTaramaMs: 0, kapanisBeklemeMs: 10 },
    );
    katman.servis.depo.elleEkle('atlas.com', SIMDI);
    const durdur = katman.tikBaslat();
    await vi.waitFor(() => { expect(istekler).toHaveLength(1); });
    expect(katman.servis.taraniyor).toBe(true);
    await durdur();
    expect(katman.servis.taraniyor).toBe(false);
    expect(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM kesif_gozlemi WHERE kaynak = 'rdap'")?.n).toBe(0);
  });
});

describe('keşif showcase kaynağı', () => {
  const ayar = (crmUrl?: string): OfisYaml => OfisYamlSemasi.parse({
    surum: 4, ofis: { ad: 'Ofis' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
    hesaplar: [{ id: 'c1', saglayici: 'claude', home: '/tmp/c1' }], projeler: { showcase: { kurum: 'meanval' } },
    ...(crmUrl === undefined ? {} : { crm: { kaynak: 'showcase', url: crmUrl, sir: 'ofis.showcase' } }),
  });

  it('CRM hedefi yoksa ya da anlık eski hedeften kaldıysa müşteri alanları aday olmaz', () => {
    const durum = { etkin: ayar('https://crm.ornek.test'), elleYenileGerekli: false };
    const { servis } = kesifKur({
      sunucu: { kayitModu: { acik: false }, metotKaydet: () => undefined },
      db, etkin: () => durum.etkin, yazici: { yaz: () => undefined }, coolify: () => [],
      finansGorunumu: () => ({
        elleYenileGerekli: durum.elleYenileGerekli, hizmetler: [{ alanAdi: 'musteri.com', domainBitisTarihi: '2027-01-01' }],
      }),
      dikis: { saat: () => SIMDI, kesif: { cozumle: async () => ['93.184.216.34'], dns: sahteDns } },
    });
    expect(servis.adaylar().map((a) => a.alan)).toEqual(['musteri.com']);
    durum.elleYenileGerekli = true;
    expect(servis.adaylar()).toEqual([]);
    expect(servis.tik(SIMDI)).toBe(false);
    durum.elleYenileGerekli = false;
    durum.etkin = ayar();
    expect(servis.adaylar()).toEqual([]);
    expect(servis.tik(SIMDI)).toBe(false);
  });
});
