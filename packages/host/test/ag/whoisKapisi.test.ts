import { createServer, type AddressInfo, type Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { KesifAgHatasi } from '../../src/ag/kesifKapisi.js';
import { TR_WHOIS_SUNUCUSU, WhoisKapisi, whoisIstegiYap, type WhoisTasiyiciGirdisi } from '../../src/ag/whoisKapisi.js';

const GENEL = '193.140.100.10';
const metin = (s: string): Uint8Array => new TextEncoder().encode(s);

async function kod(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (hata) {
    if (hata instanceof KesifAgHatasi) return hata.kod;
    throw hata;
  }
  return 'basarili';
}

function kur(ek: { adresler?: readonly string[]; govde?: () => Promise<Uint8Array>; zamanAsimiMs?: number } = {}) {
  const cagrilar: WhoisTasiyiciGirdisi[] = [];
  const cozulen: string[] = [];
  const beklemeler: number[] = [];
  let simdi = 1_000;
  const kapi = new WhoisKapisi({
    cozumle: async (ad) => { cozulen.push(ad); return ek.adresler ?? [GENEL]; },
    tasiyici: async (g) => { cagrilar.push(g); return ek.govde === undefined ? metin('** Domain Name: a.com.tr\n') : ek.govde(); },
    saat: () => simdi,
    bekle: async (ms) => { beklemeler.push(ms); simdi += ms; },
    ...(ek.zamanAsimiMs === undefined ? {} : { zamanAsimiMs: ek.zamanAsimiMs }),
  });
  return { kapi, cagrilar, cozulen, beklemeler };
}

describe('whois kapısı', () => {
  it('yalnız sabit sunucuya, doğrulanan adrese ve yalnız `<alan>\\r\\n` yazar', async () => {
    const { kapi, cagrilar, cozulen } = kur();
    await expect(kapi.sorgula('a.com.tr')).resolves.toContain('a.com.tr');
    expect(cozulen).toEqual([TR_WHOIS_SUNUCUSU]);
    expect(cagrilar).toHaveLength(1);
    expect(cagrilar[0]).toMatchObject({ adres: GENEL, port: 43, istek: 'a.com.tr\r\n', azamiBayt: 16_384 });
  });

  it.each(['ornek.com', 'a.com.tr\r\nevil.tr', 'A.COM.TR', 'tr', ''])('.tr dışı ya da bozuk alan reddedilir: %j', async (alan) => {
    const { kapi, cagrilar } = kur();
    expect(await kod(kapi.sorgula(alan))).toBe('izinsiz_hedef');
    expect(cagrilar).toHaveLength(0);
  });

  it('özel adrese çözülen sunucu reddedilir', async () => {
    const { kapi, cagrilar } = kur({ adresler: [GENEL, '10.0.0.5'] });
    expect(await kod(kapi.sorgula('a.com.tr'))).toBe('ozel_adres');
    expect(cagrilar).toHaveLength(0);
  });

  it('aşırı büyük yanıt ve zaman aşımı kodlanır', async () => {
    const buyuk = kur({ govde: async () => new Uint8Array(20_000) });
    expect(await kod(buyuk.kapi.sorgula('a.com.tr'))).toBe('asiri_buyuk');
    const yavas = kur({ govde: () => new Promise(() => undefined), zamanAsimiMs: 20 });
    expect(await kod(yavas.kapi.sorgula('a.com.tr'))).toBe('zaman_asimi');
  });

  it('istekler arası en az 2 sn beklenir', async () => {
    const { kapi, beklemeler } = kur();
    await kapi.sorgula('a.com.tr');
    await kapi.sorgula('b.com.tr');
    expect(beklemeler).toEqual([2000]);
  });

  it('son tarih girişte başlar: sırada bekleme toplam 8 sn bütçesinden düşer', async () => {
    const gecikme = (ms: number): Promise<Uint8Array> => new Promise((coz) => { setTimeout(() => coz(metin('** Domain Name: a.com.tr\n')), ms); });
    let n = 0;
    const { kapi } = kur({ govde: () => gecikme(++n === 1 ? 60 : 50), zamanAsimiMs: 90 });
    const ilk = kapi.sorgula('a.com.tr');
    const ikinci = kapi.sorgula('b.com.tr');
    expect(await kod(ilk)).toBe('basarili');
    expect(await kod(ikinci)).toBe('zaman_asimi');
  });

  describe('TCP taşıyıcısı (yerel soket)', () => {
    let sunucu: Server | undefined;
    afterEach(() => { sunucu?.close(); });

    const dinle = (isle: (veri: string, yaz: (s: string) => void, kapat: () => void) => void): Promise<number> =>
      new Promise((coz) => {
        sunucu = createServer((s) => {
          s.once('data', (v) => isle(v.toString('utf8'), (x) => { s.write(x); }, () => { s.end(); }));
          s.on('error', () => undefined);
        });
        sunucu.listen(0, '127.0.0.1', () => coz((sunucu?.address() as AddressInfo).port));
      });

    it('isteği yazar, karşı taraf kapatınca gövdeyi döndürür', async () => {
      let gelen = '';
      const port = await dinle((v, yaz, kapat) => { gelen = v; yaz('No match found for x.com.tr\r\n'); kapat(); });
      const govde = await whoisIstegiYap({ adres: '127.0.0.1', port, istek: 'x.com.tr\r\n', sinyal: AbortSignal.timeout(2000), azamiBayt: 1024 });
      expect(gelen).toBe('x.com.tr\r\n');
      expect(new TextDecoder().decode(govde)).toContain('No match');
    });

    it('sınırı aşan yanıtı keser', async () => {
      const port = await dinle((_v, yaz) => { yaz('x'.repeat(4096)); });
      await expect(whoisIstegiYap({ adres: '127.0.0.1', port, istek: 'x.com.tr\r\n', sinyal: AbortSignal.timeout(2000), azamiBayt: 100 }))
        .rejects.toMatchObject({ kod: 'asiri_buyuk' });
    });
  });
});
