import { KesifListeSonucuSemasi } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { KesifAgHatasi } from '../../src/ag/kesifKapisi.js';
import type { Db } from '../../src/db.js';
import { KesifHatasi } from '../../src/kesif/hata.js';
import { KESIF_LISTE_BAYT_BUTCESI, KesifServisi } from '../../src/kesif/servis.js';
import { GUN_MS } from '../../src/kesif/takvim.js';
import { dbKur, rdapYaniti, servisKur, taramaBitir } from './ortak.js';

let db: Db;
beforeEach(() => { db = dbKur(); });
afterEach(() => { db.kapat(); });

const hataKodu = (fn: () => unknown): string => {
  try {
    fn();
  } catch (hata) {
    if (hata instanceof KesifHatasi) return hata.kod;
    throw hata;
  }
  throw new Error('hata beklendi');
};

describe('KesifServisi', () => {
  it('kabul: 24 Kas 2026, atlas.com 18 Ara → 24 gün, yaklasiyor, ilk sıra', async () => {
    const k = servisKur(db);
    k.rdap.set('atlas.com', rdapYaniti('2026-12-18T10:00:00Z'));
    k.rdap.set('uzak.com', rdapYaniti('2028-01-01T00:00:00Z'));
    k.servis.alanEkle({ alan: 'uzak.com' });
    await taramaBitir(k.servis);
    k.servis.alanEkle({ alan: 'https://www.Atlas.com/' });
    await taramaBitir(k.servis);
    k.servis.alanEkle({ alan: 'ornek.com.tr' });
    await taramaBitir(k.servis);
    const liste = KesifListeSonucuSemasi.parse(k.servis.liste());
    expect(liste.alanlar.map((a) => a.alan)).toEqual(['atlas.com', 'ornek.com.tr', 'uzak.com']);
    expect(liste.alanlar[0]).toMatchObject({
      elle: true, kaynaklar: ['elle'], uyari: 'yaklasiyor',
      sicil: { durum: 'tamam', kaynak: 'rdap', bitisGun: '2026-12-18', kalanGun: 24, kayitSirketi: 'Örnek Kayıt', bayat: false },
    });
    expect(liste.alanlar[1]).toMatchObject({ uyari: 'bilinmiyor', sicil: { durum: 'desteklenmiyor', bitis: null } });
    expect(liste.alanlar[0]?.adresler[0]).toMatchObject({ fqdn: 'atlas.com', durum: 'tamam', ipGrubu: '93.184.216.34' });
    expect(liste.alanlar[0]?.ns).toEqual(['ns1.ornek.net']);
    expect(k.urller.filter((u) => u.includes('ornek.com.tr'))).toEqual([]);
    expect(liste.observedAt).toBe(k.saat.simdi);
  });

  it('sonraki tarama hata verirse doğrulanmış bitiş korunur, durum hata; bayat bayrağı', async () => {
    const k = servisKur(db);
    k.rdap.set('atlas.com', rdapYaniti('2026-12-18T10:00:00Z'));
    k.servis.alanEkle({ alan: 'atlas.com' });
    await taramaBitir(k.servis);
    k.rdap.set('atlas.com', new KesifAgHatasi('zaman_asimi', 'x'));
    k.saat.simdi += 91 * GUN_MS;
    expect(k.servis.tara({ alan: 'atlas.com' })).toEqual({ baslatildi: true, alanSayisi: 1 });
    await taramaBitir(k.servis);
    const [alan] = k.servis.liste().alanlar;
    expect(alan?.sicil).toMatchObject({ durum: 'hata', hata: 'zaman_asimi', bitis: '2026-12-18T10:00:00Z', bayat: true, kalanGun: -67 });
    expect(alan?.uyari).toBe('gecti');
  });

  it('tek uçuş; olayda alan adı yok; aday yokken taşıyıcı çağrılmaz', async () => {
    const k = servisKur(db);
    expect(k.servis.tara()).toEqual({ baslatildi: false, alanSayisi: 0 });
    expect(k.servis.tik()).toBe(false);
    expect(k.urller).toEqual([]);
    k.servis.alanEkle({ alan: 'atlas.com' });
    expect(k.servis.taraniyor).toBe(true);
    expect(k.servis.tara()).toEqual({ baslatildi: false, alanSayisi: 1 });
    await taramaBitir(k.servis);
    expect(k.urller).toHaveLength(1);
    expect(k.olaylar.map((o) => o.type)).toEqual(['kesif.guncellendi', 'kesif.guncellendi']);
    expect(JSON.stringify(k.olaylar)).not.toContain('atlas');
    expect(k.olaylar.at(-1)).toMatchObject({ alanSayisi: 1, uyariSayisi: 0, hataSayisi: 0 });
    // Vadesi gelmemiş alan tikte taranmaz; bir hafta sonra taranır.
    expect(k.servis.tik()).toBe(false);
    k.saat.simdi += 7 * GUN_MS;
    expect(k.servis.tik()).toBe(true);
    await taramaBitir(k.servis);
    expect(k.urller).toHaveLength(2);
  });

  it('elle ekle/sil; alan_var, gecersiz_alan, alan_yok; otomatik kaynaktan gelen silinince görünür kalır', async () => {
    const k = servisKur(db, { etkin: null, coolify: [{ kurumId: 'meanval', uygulamalar: [{ fqdn: ['app.ornek.com'] }] }] });
    expect(k.servis.alanEkle({ alan: 'www.ornek.com' })).toEqual({ alan: 'ornek.com' });
    expect(hataKodu(() => k.servis.alanEkle({ alan: 'ornek.com' }))).toBe('alan_var');
    expect(hataKodu(() => k.servis.alanEkle({ alan: 'x.vercel.app' }))).toBe('gecersiz_alan');
    expect(hataKodu(() => k.servis.alanEkle({ alan: '1.2.3.4' }))).toBe('gecersiz_alan');
    expect(hataKodu(() => k.servis.alanSil({ alan: 'yok.com' }))).toBe('alan_yok');
    expect(hataKodu(() => k.servis.tara({ alan: 'yok.com' }))).toBe('alan_yok');
    await taramaBitir(k.servis);
    expect(k.servis.liste().alanlar[0]).toMatchObject({ elle: true, kaynaklar: ['elle', 'coolify'], kurumIdler: ['meanval'] });
    k.servis.alanSil({ alan: 'ornek.com' });
    expect(k.servis.liste().alanlar[0]).toMatchObject({ elle: false, kaynaklar: ['coolify'] });
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM kesif_gozlemi')?.n).toBeGreaterThan(0);
  });

  it('kurum filtresi: kurumu içeren ya da boş olan satırlar', () => {
    const k = servisKur(db, {
      etkin: null,
      coolify: [
        { kurumId: 'meanval', uygulamalar: [{ fqdn: ['a.kurum-ornek.com'] }] },
        { kurumId: 'musteri', uygulamalar: [{ fqdn: ['musteri.com'] }] },
      ],
    });
    k.servis.depo.elleEkle('elle.com', 1);
    expect(k.servis.liste({ kurumId: 'meanval' }).alanlar.map((a) => a.alan)).toEqual(['elle.com', 'kurum-ornek.com']);
    expect(k.servis.liste().alanlar).toHaveLength(3);
  });

  it('kayitFarkiGun: sicil bitişi − showcase kaydı', async () => {
    const k = servisKur(db, { etkin: null, coolify: [], showcase: [{ alanAdi: 'mavifilms.com', domainBitisTarihi: '2027-03-01' }] });
    k.rdap.set('mavifilms.com', rdapYaniti('2027-03-02T05:00:00Z'));
    expect(k.servis.liste().alanlar[0]).toMatchObject({ kayitBitisGun: '2027-03-01', kayitFarkiGun: null, sicil: { durum: 'bekliyor' } });
    k.servis.tara();
    await taramaBitir(k.servis);
    expect(k.servis.liste().alanlar[0]).toMatchObject({ kaynaklar: ['showcase'], kayitBitisGun: '2027-03-01', kayitFarkiGun: 1 });
  });

  it('saklı bozuk bitiş yalnız kendi alanını etkiler; liste ve tik düşmez', () => {
    const k = servisKur(db);
    k.servis.depo.elleEkle('bozuk.com', 1);
    k.servis.depo.elleEkle('saglam.com', 1);
    const yaz = (alan: string, bitis: string): void => {
      k.servis.depo.sicilYaz(alan, { durum: 'tamam', bitis, kayitSirketi: null, hata: null }, k.saat.simdi);
    };
    yaz('bozuk.com', '0001-01-01T00:00:00Z');
    yaz('saglam.com', '2026-12-18T10:00:00Z');
    const liste = KesifListeSonucuSemasi.parse(k.servis.liste());
    expect(liste.alanlar.find((a) => a.alan === 'bozuk.com')).toMatchObject({ uyari: 'bilinmiyor', sicil: { bitis: null, kalanGun: null } });
    expect(liste.alanlar.find((a) => a.alan === 'saglam.com')?.sicil.kalanGun).toBe(24);
    expect(() => k.servis.tik()).not.toThrow();
  });

  it('başka alanın RDAP yanıtı doğrulanmış bitişi ezmez', async () => {
    const k = servisKur(db);
    k.rdap.set('atlas.com', rdapYaniti('2026-12-18T10:00:00Z'));
    k.servis.alanEkle({ alan: 'atlas.com' });
    await taramaBitir(k.servis);
    k.rdap.set('atlas.com', rdapYaniti('2030-01-01T00:00:00Z', 'Başka', 'baska.com'));
    k.servis.tara({ alan: 'atlas.com' });
    await taramaBitir(k.servis);
    expect(k.servis.liste().alanlar[0]?.sicil).toMatchObject({ durum: 'hata', hata: 'gecersiz_yanit', bitis: '2026-12-18T10:00:00Z' });
  });

  it('liste yükü bütçeyi aşmaz: önce sondaki alt adlar, gerekirse satırlar atılır', () => {
    const uygulamalar = Array.from({ length: 500 }, (_, i) => ({
      fqdn: Array.from({ length: 32 }, (_, j) => `${'x'.repeat(40)}${j}.alan-adi-${String(i).padStart(3, '0')}.com`),
    }));
    const k = servisKur(db, { etkin: null, coolify: [{ kurumId: 'meanval', uygulamalar }] });
    const liste = KesifListeSonucuSemasi.parse(k.servis.liste());
    expect(Buffer.byteLength(JSON.stringify(liste))).toBeLessThanOrEqual(KESIF_LISTE_BAYT_BUTCESI);
    expect(liste.kirpildi).toBe(true);
    expect(liste.alanlar).toHaveLength(500);
    expect(liste.alanlar[0]?.adresler.length).toBeGreaterThan(1);
    expect(liste.alanlar.at(-1)?.adresler).toHaveLength(1);
    expect(servisKur(db).servis.liste().kirpildi).toBeUndefined();
  });

  it('kapanış DNS sorgusu sürerken gelirse sonuç yazılmaz, sonraki sorgu başlamaz', async () => {
    const kapanis = new AbortController();
    const sorgular: string[] = [];
    const servis = new KesifServisi({
      db, kaynak: () => ({ etkin: null, coolify: [] }), sicilToplayicilar: [], sinyal: kapanis.signal,
      dns: { topla: async (fqdn) => {
        sorgular.push(fqdn);
        kapanis.abort(new Error('kapanis'));
        return { fqdn, durum: 'tamam', ns: [], mx: [], a: ['93.184.216.34'], aaaa: [], cname: null, ipGrubu: null };
      } },
    });
    servis.depo.elleEkle('ornek.com.tr', 1);
    servis.depo.elleEkle('ikinci.com.tr', 1);
    servis.tara();
    await taramaBitir(servis);
    expect(sorgular).toHaveLength(1);
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM kesif_gozlemi')?.n).toBe(0);
  });

  it('elle sınırı', () => {
    const k = servisKur(db);
    for (let i = 0; i < 200; i += 1) k.servis.depo.elleEkle(`a${i}.com`, 1);
    expect(hataKodu(() => k.servis.alanEkle({ alan: 'yeni.com' }))).toBe('alan_siniri');
  });
});
