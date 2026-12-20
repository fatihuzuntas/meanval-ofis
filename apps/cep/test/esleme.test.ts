import {
  b64e,
  istekDogrula,
  katilimAc,
  katilimImzaDogrula,
  kimlikUret,
  qrMetniUret,
  rastgeleBaytlar,
  sasHesapla,
  type EslemeQr,
} from '@ofis/mobil-protokol';
import { describe, expect, it } from 'vitest';
import { BellekDepo } from '../src/cekirdek/depo.js';
import { eslemeBaslat, EslemeHatasi, eslemeParcasiniAl, eslemeYokla } from '../src/cekirdek/esleme.js';
import { pinKur } from '../src/cekirdek/kilit.js';
import {
  bugunPaketi,
  eslenmisDepo,
  hataYanit,
  jsonYanit,
  macKur,
  macZarfi,
  ROLE,
  SahteRole,
  type MacAnahtarlari,
} from './sahte.js';

function qrUret(mac: MacAnahtarlari, r = ROLE): EslemeQr {
  return { v: 1, r, e: kimlikUret(), k: b64e(rastgeleBaytlar(16)), x: mac.x.acik, s: mac.e.acik };
}

function konum(url: string) {
  const u = new URL(url);
  return { hash: u.hash, origin: u.origin, pathname: u.pathname, search: u.search };
}

describe('eşleme parçası', () => {
  it('QR yükünü çözer ve parçayı hemen siler', async () => {
    const mac = await macKur();
    const qr = qrUret(mac);
    const cagrilar: string[] = [];
    const sonuc = eslemeParcasiniAl(konum(qrMetniUret(qr)), { replaceState: (_v, _b, url) => cagrilar.push(url) });
    expect(sonuc).toEqual(qr);
    expect(cagrilar).toEqual(['/']);
  });

  it('parça yoksa null döner ve geçmişe dokunmaz', () => {
    const cagrilar: string[] = [];
    expect(eslemeParcasiniAl(konum(`${ROLE}/`), { replaceState: (_v, _b, url) => cagrilar.push(url) })).toBeNull();
    expect(cagrilar).toEqual([]);
  });

  it('köken uyuşmazlığını reddeder (parça yine silinir)', async () => {
    const mac = await macKur();
    const metin = qrMetniUret(qrUret(mac, 'https://baska.ornek.test'));
    const cagrilar: string[] = [];
    const k = { ...konum(metin), origin: ROLE };
    expect(() => eslemeParcasiniAl(k, { replaceState: (_v, _b, url) => cagrilar.push(url) })).toThrow(
      expect.objectContaining({ kod: 'koken_uyusmuyor' }),
    );
    expect(cagrilar).toHaveLength(1);
  });

  it('loopback geliştirmede köken gevşer; bozuk parça gecersiz_baglanti', async () => {
    const mac = await macKur();
    const qr = qrUret(mac, 'http://127.0.0.1:8787');
    const k = { ...konum(qrMetniUret(qr)), origin: 'http://localhost:5174' };
    expect(eslemeParcasiniAl(k, { replaceState: () => undefined })?.e).toBe(qr.e);
    const bozuk = { hash: '#e=bozuk!!', origin: ROLE, pathname: '/', search: '' };
    expect(() => eslemeParcasiniAl(bozuk, { replaceState: () => undefined })).toThrow(EslemeHatasi);
  });
});

describe('eşleme akışı (sahte röle)', () => {
  it('katil → durum (bekliyor, etkin) → etkin; SAS Mac tarafıyla aynı', async () => {
    const mac = await macKur();
    const qr = qrUret(mac);
    const depo = new BellekDepo();
    let saat = 1_800_000_000_000;
    let macSas = '';
    let telE = '';
    let yoklama = 0;
    const role = new SahteRole()
      .yol('POST', '/v1/esleme/katil', async (i) => {
        const katilim: unknown = JSON.parse(i.govde);
        expect(await katilimImzaDogrula(katilim as never)).toBe(true);
        const acik = await katilimAc(katilim, { macXGizli: mac.x.gizli, macXAcik: mac.x.acik, kod: qr.k, eslemeId: qr.e, simdi: saat });
        telE = acik.telE;
        macSas = await sasHesapla({ macX: mac.x.acik, macE: mac.e.acik, telX: acik.telX, telE: acik.telE, eslemeId: qr.e });
        return jsonYanit({ durum: 'bekliyor' }, 202);
      })
      .yol('GET', '/v1/esleme/durum', async (i) => {
        await istekDogrula({
          yontem: 'GET',
          yolVeSorgu: i.yol,
          zaman: Number(i.basliklar['x-cep-zaman']),
          govde: '',
          imza: i.basliklar['x-cep-imza'] ?? '',
          edAcik: telE,
          simdi: saat,
        });
        yoklama += 1;
        return jsonYanit({ durum: yoklama < 2 ? 'bekliyor' : 'etkin' });
      });
    const ortam = { depo, fetch: role.fetch, saat: () => saat, kok: ROLE };
    const { bilgi, sas } = await eslemeBaslat(qr, ortam);
    expect(sas).toMatch(/^\d{6}$/);
    expect(sas).toBe(macSas);
    expect(bilgi.durum).toBe('bekliyor');
    const etkin = await eslemeYokla(ortam, { bekle: async () => void (saat += 2000) });
    expect(etkin.durum).toBe('etkin');
    expect((await depo.eslemeAl())?.durum).toBe('etkin');
    expect(await depo.bekleyenEslemeAl()).toBeNull();
    expect(yoklama).toBe(2);
    expect(role.istekler[1]?.yol).toBe(`/v1/esleme/durum?eslemeId=${qr.e}`);
  });

  it.each([
    [409, 'esleme_kullanildi'],
    [410, 'esleme_suresi_doldu'],
  ])('röle %i → %s', async (durum, kod) => {
    const mac = await macKur();
    const depo = new BellekDepo();
    const role = new SahteRole().yol('POST', '/v1/esleme/katil', () => hataYanit(kod, durum));
    await expect(eslemeBaslat(qrUret(mac), { depo, fetch: role.fetch, saat: () => 1, kok: ROLE })).rejects.toMatchObject({ kod });
    expect(await depo.eslemeAl()).toBeNull();
  });

  it('kripto desteklenmiyorsa anahtar üretmeden durur', async () => {
    const mac = await macKur();
    const role = new SahteRole();
    const ortam = { depo: new BellekDepo(), fetch: role.fetch, saat: () => 1, kok: ROLE, kriptoDenetle: async () => false };
    await expect(eslemeBaslat(qrUret(mac), ortam)).rejects.toMatchObject({ kod: 'kripto_desteklenmiyor' });
    expect(role.istekler).toHaveLength(0);
  });

  it('masaüstü reddederse esleme_reddedildi', async () => {
    const mac = await macKur();
    const depo = new BellekDepo();
    const role = new SahteRole()
      .yol('POST', '/v1/esleme/katil', () => jsonYanit({ durum: 'bekliyor' }, 202))
      .yol('GET', '/v1/esleme/durum', () => jsonYanit({ durum: 'reddedildi' }));
    const ortam = { depo, fetch: role.fetch, saat: () => 1_800_000_000_000, kok: ROLE };
    await eslemeBaslat(qrUret(mac), ortam);
    await expect(eslemeYokla(ortam, { bekle: async () => undefined })).rejects.toMatchObject({ kod: 'esleme_reddedildi' });
    expect(await depo.bekleyenEslemeAl()).toBeNull();
  });
});

describe('yeniden eşleme', () => {
  async function eskiEslemeKur() {
    const eskiMac = await macKur();
    const e = await eslenmisDepo(eskiMac);
    await pinKur(e.depo, '2468', 1000);
    const zarf = await macZarfi(eskiMac, { cihazId: e.cihazId, telX: e.tel.x.acik }, bugunPaketi(0), { sira: 1, zaman: 1 });
    await e.depo.gidenYaz({
      islemId: 'i'.repeat(22),
      zarfId: zarf.id,
      tur: 'is.gonder',
      zarf,
      durum: 'telefonda',
      olusturuldu: 1,
      deneme: 0,
      sonrakiDeneme: 0,
    });
    return e;
  }

  it('SAS onayı olmadan (ret) eski anahtar, eşleme ve iletilmemiş iş korunur', async () => {
    const e = await eskiEslemeKur();
    const role = new SahteRole()
      .yol('POST', '/v1/esleme/katil', () => jsonYanit({ durum: 'bekliyor' }, 202))
      .yol('GET', '/v1/esleme/durum', () => jsonYanit({ durum: 'reddedildi' }));
    const ortam = { depo: e.depo, fetch: role.fetch, saat: () => 1_800_000_000_000, kok: ROLE };
    const { bilgi } = await eslemeBaslat(qrUret(await macKur()), ortam);
    // Bekleme sırasında etkin eşleme hâlâ eskisi.
    expect((await e.depo.eslemeAl())?.cihazId).toBe(e.cihazId);
    expect((await e.depo.bekleyenEslemeAl())?.bilgi.cihazId).toBe(bilgi.cihazId);
    await expect(eslemeYokla(ortam, { bekle: async () => undefined })).rejects.toMatchObject({ kod: 'esleme_reddedildi' });
    expect(await e.depo.anahtarlarAl()).toBe(e.tel);
    expect((await e.depo.eslemeAl())?.cihazId).toBe(e.cihazId);
    expect(await e.depo.gidenListe()).toHaveLength(1);
    expect(await e.depo.bekleyenEslemeAl()).toBeNull();
  });

  it('onaylanınca yeni eşlemeye geçer; eski veri silinir, uygulama kilidi korunur', async () => {
    const e = await eskiEslemeKur();
    const kilit = await e.depo.kilitAl();
    const role = new SahteRole()
      .yol('POST', '/v1/esleme/katil', () => jsonYanit({ durum: 'bekliyor' }, 202))
      .yol('GET', '/v1/esleme/durum', () => jsonYanit({ durum: 'etkin' }));
    const ortam = { depo: e.depo, fetch: role.fetch, saat: () => 1_800_000_000_000, kok: ROLE };
    const { bilgi } = await eslemeBaslat(qrUret(await macKur()), ortam);
    const etkin = await eslemeYokla(ortam, { bekle: async () => undefined });
    expect(etkin.cihazId).toBe(bilgi.cihazId);
    expect(await e.depo.eslemeAl()).toMatchObject({ cihazId: bilgi.cihazId, durum: 'etkin' });
    expect(await e.depo.anahtarlarAl()).not.toBe(e.tel);
    expect(await e.depo.gidenListe()).toHaveLength(0);
    expect(await e.depo.bekleyenEslemeAl()).toBeNull();
    expect(await e.depo.kilitAl()).toEqual(kilit);
  });
});
