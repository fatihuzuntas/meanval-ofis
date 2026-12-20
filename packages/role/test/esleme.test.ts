import { afterEach, describe, expect, it } from 'vitest';
import { b64e, katilimOlustur, kimlikUret, rastgeleBaytlar } from '@ofis/mobil-protokol';
import { elSikis, istek, ortamKur, telefonEsle, telZarfi, ucUret, type Ortam, type TestIstemci } from './yardimci.js';

let ortam: Ortam | null = null;
afterEach(async () => {
  await ortam?.role.kapat();
  ortam = null;
});

async function katilimYap(o: Ortam, eslemeId: string) {
  const tel = await ucUret();
  const id = kimlikUret();
  const qr = { v: 1 as const, r: `http://127.0.0.1:${o.port}`, e: eslemeId, k: b64e(rastgeleBaytlar(16)), x: o.mac.x.acik, s: o.mac.e.acik };
  const katilim = await katilimOlustur({ qr, cihazId: id, telX: tel.x.acik, telE: tel.e.acik, telEdGizli: tel.e.gizli, zaman: o.saat.simdi });
  return { tel, id, katilim };
}

async function eslemeAc(mac: TestIstemci, o: Ortam): Promise<string> {
  const eslemeId = kimlikUret();
  mac.gonder({ t: 'esleme.ac', eslemeId, bitis: o.saat.simdi + 300_000 });
  await mac.esitle();
  return eslemeId;
}

const hataKodu = (g: unknown) => (g as { hata: { kod: string } }).hata.kod;

describe('eşleme', () => {
  it('aç → katıl (202) → Mac katılımı alır → durum bekliyor → onay → etkin; ikinci katılım reddedilir', async () => {
    const o = await ortamKur();
    ortam = o;
    const mac = await elSikis(o.port, 'mac', 'mac', o.mac.e.gizli);
    const eslemeId = await eslemeAc(mac, o);
    const { tel, id, katilim } = await katilimYap(o, eslemeId);
    const yanit = await istek(o.port, { yol: '/v1/esleme/katil', govde: katilim });
    expect(yanit.durum).toBe(202);
    expect(yanit.govde).toEqual({ durum: 'bekliyor' });
    expect((await mac.bekle('esleme.katilim')).katilim).toEqual(katilim);

    const durumYolu = `/v1/esleme/durum?eslemeId=${eslemeId}`;
    const imza = () => ({ cihazId: id, edGizli: tel.e.gizli, zaman: o.saat.simdi++ });
    expect((await istek(o.port, { yol: durumYolu, imza: imza() })).govde).toEqual({ durum: 'bekliyor' });
    // Bekleyen cihaz diğer imzalı uçları kullanamaz, WS'e giremez.
    expect((await istek(o.port, { yol: '/v1/durum', imza: imza() })).durum).toBe(403);

    const ikinci = await katilimYap(o, eslemeId);
    const ret = await istek(o.port, { yol: '/v1/esleme/katil', govde: ikinci.katilim });
    expect(ret.durum).toBe(409);
    expect(hataKodu(ret.govde)).toBe('esleme_kullanildi');

    mac.gonder({ t: 'esleme.onayla', eslemeId, cihazId: id });
    await mac.esitle();
    expect((await istek(o.port, { yol: durumYolu, imza: imza() })).govde).toEqual({ durum: 'etkin' });
    const telWs = await elSikis(o.port, 'tel', id, tel.e.gizli);
    telWs.kapat();
    mac.kapat();
  });

  it('5 dk sonra katılım esleme_suresi_doldu; bilinmeyen eşleme esleme_yok; bozuk imza imza_gecersiz', async () => {
    const o = await ortamKur();
    ortam = o;
    const mac = await elSikis(o.port, 'mac', 'mac', o.mac.e.gizli);
    const eslemeId = await eslemeAc(mac, o);
    const { katilim } = await katilimYap(o, eslemeId);
    o.saat.simdi += 300_001;
    const gec = await istek(o.port, { yol: '/v1/esleme/katil', govde: katilim });
    expect(gec.durum).toBe(410);
    expect(hataKodu(gec.govde)).toBe('esleme_suresi_doldu');

    const yok = await katilimYap(o, kimlikUret());
    expect(hataKodu((await istek(o.port, { yol: '/v1/esleme/katil', govde: yok.katilim })).govde)).toBe('esleme_yok');

    const yeni = await eslemeAc(mac, o);
    const bozuk = await katilimYap(o, yeni);
    const imza = bozuk.katilim.imza;
    const tersImza = `${imza.slice(0, 10)}${imza[10] === 'A' ? 'B' : 'A'}${imza.slice(11)}`;
    const r = await istek(o.port, { yol: '/v1/esleme/katil', govde: { ...bozuk.katilim, imza: tersImza } });
    expect(hataKodu(r.govde)).toBe('imza_gecersiz');
    const bicimsiz = await istek(o.port, { yol: '/v1/esleme/katil', govde: { v: 1 } });
    expect(bicimsiz.durum).toBe(400);
    mac.kapat();
  });

  it('Mac anahtarı yoksa katılım yetkisiz; reddedilen eşleme telefonda reddedildi görünür', async () => {
    const anahtarsiz = await ortamKur({ macAnahtari: null });
    const { katilim } = await katilimYap(anahtarsiz, kimlikUret());
    const r = await istek(anahtarsiz.port, { yol: '/v1/esleme/katil', govde: katilim });
    expect(r.durum).toBe(403);
    expect(hataKodu(r.govde)).toBe('yetkisiz');
    await anahtarsiz.role.kapat();

    const o = await ortamKur();
    ortam = o;
    const mac = await elSikis(o.port, 'mac', 'mac', o.mac.e.gizli);
    const eslemeId = await eslemeAc(mac, o);
    const k = await katilimYap(o, eslemeId);
    expect((await istek(o.port, { yol: '/v1/esleme/katil', govde: k.katilim })).durum).toBe(202);
    mac.gonder({ t: 'esleme.reddet', eslemeId });
    await mac.esitle();
    const durum = await istek(o.port, {
      yol: `/v1/esleme/durum?eslemeId=${eslemeId}`,
      imza: { cihazId: k.id, edGizli: k.tel.e.gizli, zaman: o.saat.simdi },
    });
    expect(durum.govde).toEqual({ durum: 'reddedildi' });
    mac.kapat();
  });

  it('Mac katılımdan sonra bağlanırsa bekleyen katılım iletilir', async () => {
    const o = await ortamKur();
    ortam = o;
    const mac = await elSikis(o.port, 'mac', 'mac', o.mac.e.gizli);
    const eslemeId = await eslemeAc(mac, o);
    mac.kapat();
    await mac.kapanis;
    const k = await katilimYap(o, eslemeId);
    expect((await istek(o.port, { yol: '/v1/esleme/katil', govde: k.katilim })).durum).toBe(202);
    const mac2 = await elSikis(o.port, 'mac', 'mac', o.mac.e.gizli);
    expect((await mac2.bekle('esleme.katilim')).katilim.cihazId).toBe(k.id);
    mac2.kapat();
  });

  it('yeni cihaz onayı eski cihazı iptal eder: bekleyenleri silinir, bağlantısı 4403', async () => {
    const o = await ortamKur();
    ortam = o;
    const mac = await elSikis(o.port, 'mac', 'mac', o.mac.e.gizli);
    const eski = await telefonEsle(o, mac);
    const eskiWs = await elSikis(o.port, 'tel', eski.id, eski.e.gizli);
    const z = await telZarfi(o, eski);
    eskiWs.gonder({ t: 'zarf', zarf: z });
    await eskiWs.bekle('alindi');
    await mac.bekle('zarf');
    await telefonEsle(o, mac);
    expect(await eskiWs.kapanis).toBe(4403);
    mac.gonder({ t: 'bekleyenler', en: 10 });
    expect((await mac.bekle('bekleyen.bitti')).kalan).toBe(0);
    expect(mac.mesajlar.some((m) => m.t === 'zarf')).toBe(false);
    const r = await istek(o.port, { yol: '/v1/durum', imza: { cihazId: eski.id, edGizli: eski.e.gizli, zaman: o.saat.simdi } });
    expect(hataKodu(r.govde)).toBe('cihaz_iptal');
    mac.kapat();
  });

  it('ROLE_MAC_ANAHTARI değişince açılışta tüm cihazlar iptal', async () => {
    const o = await ortamKur();
    const mac = await elSikis(o.port, 'mac', 'mac', o.mac.e.gizli);
    const tel = await telefonEsle(o, mac);
    mac.kapat();
    await o.role.kapat();
    const yeniMac = await ucUret();
    const o2 = await ortamKur({ veriDizini: o.dizin }, {}, yeniMac);
    ortam = o2;
    const r = await istek(o2.port, { yol: '/v1/durum', imza: { cihazId: tel.id, edGizli: tel.e.gizli, zaman: o2.saat.simdi } });
    expect(hataKodu(r.govde)).toBe('cihaz_iptal');
  });
});
