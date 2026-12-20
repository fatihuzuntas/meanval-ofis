import { describe, expect, it } from 'vitest';
import { KesifAgHatasi, type KesifJsonYaniti } from '../../src/ag/kesifKapisi.js';
import { RdapToplayici, rdapAyristir, rdapKimlikUyar, rfc3339Coz } from '../../src/kesif/rdap.js';
import { RDAP_BOOTSTRAP_TARIHI, RDAP_KOK_URLLERI, rdapKoku } from '../../src/kesif/rdapKokleri.js';

// Verisign biçimli (kısaltılmış) yanıt.
const VERISIGN = {
  objectClassName: 'domain',
  ldhName: 'ATLAS.COM',
  events: [
    { eventAction: 'registration', eventDate: '2023-12-18T09:12:01Z' },
    { eventAction: 'expiration', eventDate: '2026-12-18T09:12:01Z' },
    { eventAction: 'last update of RDAP database', eventDate: '2026-11-24T08:00:00Z' },
  ],
  entities: [
    { objectClassName: 'entity', roles: ['technical'], vcardArray: ['vcard', [['fn', {}, 'text', 'Teknik']]] },
    {
      objectClassName: 'entity', roles: ['registrar'],
      vcardArray: ['vcard', [['version', {}, 'text', '4.0'], ['fn', {}, 'text', 'Örnek Kayıt\u0007 A.Ş.']]],
    },
  ],
};

describe('rdapAyristir', () => {
  it('expiration ve registrar fn alınır, kontrol karakteri silinir', () => {
    expect(rdapAyristir(VERISIGN)).toEqual({ bitis: '2026-12-18T09:12:01Z', kayitSirketi: 'Örnek Kayıt A.Ş.' });
  });

  it('eksik ya da bozuk alan atılır, hata olmaz', () => {
    expect(rdapAyristir(null)).toEqual({ bitis: null, kayitSirketi: null });
    expect(rdapAyristir({ events: 'x', entities: [{ roles: 'registrar' }] })).toEqual({ bitis: null, kayitSirketi: null });
    expect(rdapAyristir({ events: [{ eventAction: 'expiration', eventDate: 'yarın' }] })).toEqual({ bitis: null, kayitSirketi: null });
    const uzun = { entities: [{ roles: ['registrar'], vcardArray: ['vcard', [['fn', {}, 'text', 'x'.repeat(500)]]] }] };
    expect(rdapAyristir(uzun).kayitSirketi).toHaveLength(160);
  });
});

describe('RDAP tarih ve kimlik denetimi', () => {
  it('takvimce geçersiz ve aralık dışı tarih reddedilir; dilim kayması UTC\'ye çevrilir', () => {
    expect(rfc3339Coz('2026-02-30T00:00:00Z')).toBeNull();
    expect(rfc3339Coz('0001-01-01T00:00:00Z')).toBeNull();
    expect(rfc3339Coz('9999-12-31T00:00:00Z')).toBeNull();
    expect(rfc3339Coz('2026-12-18T25:00:00Z')).toBeNull();
    expect(rfc3339Coz('2026-12-18')).toBeNull();
    expect(rfc3339Coz('2026-12-18T09:12:01.123Z')).toBe('2026-12-18T09:12:01Z');
    expect(rfc3339Coz('2026-12-18T03:00:00+03:00')).toBe('2026-12-18T00:00:00Z');
    expect(rfc3339Coz('2028-02-29T00:00:00z')).toBe('2028-02-29T00:00:00Z');
    expect(rdapAyristir({ events: [{ eventAction: 'expiration', eventDate: '2026-02-30T00:00:00Z' }] }).bitis).toBeNull();
  });

  it('yalnız istenen alanın domain nesnesi kabul edilir', () => {
    expect(rdapKimlikUyar(VERISIGN, 'atlas.com')).toBe(true);
    expect(rdapKimlikUyar(VERISIGN, 'baska.com')).toBe(false);
    expect(rdapKimlikUyar({ ...VERISIGN, objectClassName: 'entity' }, 'atlas.com')).toBe(false);
    expect(rdapKimlikUyar({ objectClassName: 'domain', unicodeName: 'çiçek.com.' }, 'xn--iek-1lab.com')).toBe(true);
    expect(rdapKimlikUyar({ objectClassName: 'domain' }, 'atlas.com')).toBe(false);
  });
});

describe('RdapToplayici', () => {
  const kur = (yanit: (url: string) => Promise<KesifJsonYaniti>) => {
    const urller: string[] = [];
    const beklemeler: number[] = [];
    let simdi = 1000;
    const t = new RdapToplayici({
      kapi: { jsonGetir: async (url) => { urller.push(url); return yanit(url); } },
      saat: () => simdi, bekle: async (ms) => { beklemeler.push(ms); simdi += ms; },
    });
    return { t, urller, beklemeler };
  };

  it('bootstrap kopyası: .com var, .tr yok', () => {
    expect(rdapKoku('com')).toBe('https://rdap.verisign.com/com/v1/');
    expect(rdapKoku('tr')).toBeNull();
    expect(RDAP_BOOTSTRAP_TARIHI).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(RDAP_KOK_URLLERI.every((u) => u.startsWith('https://') && u.endsWith('/'))).toBe(true);
  });

  it('domain yolunu sorar; 200 tamam, 404 bulunamadi, ağ hatası hata; .tr desteklenmez', async () => {
    const { t, urller } = kur(async (url) => {
      if (url.endsWith('/yok.com')) return { durum: 404, govde: null, sonUrl: url };
      if (url.endsWith('/hiz.com')) throw new KesifAgHatasi('hiz_siniri', 'x', 60);
      return { durum: 200, govde: VERISIGN, sonUrl: url };
    });
    expect(t.destekler('ornek.com.tr')).toBe(false);
    expect(t.destekler('ornek.com')).toBe(true);
    expect(await t.topla('atlas.com')).toEqual({
      durum: 'tamam', bitis: '2026-12-18T09:12:01Z', kayitSirketi: 'Örnek Kayıt A.Ş.', hata: null,
    });
    expect(urller[0]).toBe('https://rdap.verisign.com/com/v1/domain/atlas.com');
    expect(await t.topla('yok.com')).toEqual({ durum: 'bulunamadi', bitis: null, kayitSirketi: null, hata: null });
    expect(await t.topla('hiz.com')).toEqual({ durum: 'hata', bitis: null, kayitSirketi: null, hata: 'hiz_siniri', bekleSn: 60 });
  });

  it('aynı köke iki istek arasında 1500 ms beklenir; başka köke beklenmez', async () => {
    const { t, beklemeler } = kur(async (url) => ({ durum: 404, govde: null, sonUrl: url }));
    await t.topla('a.com');
    await t.topla('b.org');
    await t.topla('c.com');
    expect(beklemeler).toEqual([1500]);
  });

  it('başka alanın yanıtı gecersiz_yanit olur', async () => {
    const { t } = kur(async (url) => ({ durum: 200, govde: VERISIGN, sonUrl: url }));
    expect(await t.topla('baska.com')).toEqual({ durum: 'hata', bitis: null, kayitSirketi: null, hata: 'gecersiz_yanit' });
  });

  it('429 veren kök engel süresince ağa çıkılmadan hiz_siniri döner; süre dolunca yeniden sorulur', async () => {
    const urller: string[] = [];
    let simdi = 1000;
    const t = new RdapToplayici({
      kapi: { jsonGetir: async (url) => {
        urller.push(url);
        if (urller.length === 1) throw new KesifAgHatasi('hiz_siniri', 'x', 120);
        return { durum: 404, govde: null, sonUrl: url };
      } },
      saat: () => simdi, bekle: async (ms) => { simdi += ms; },
    });
    expect(await t.topla('a.com')).toMatchObject({ hata: 'hiz_siniri', bekleSn: 120 });
    simdi += 30_000;
    expect(await t.topla('b.com')).toMatchObject({ durum: 'hata', hata: 'hiz_siniri', bekleSn: 90 });
    expect(urller).toHaveLength(1);
    simdi += 90_000;
    expect(await t.topla('b.com')).toMatchObject({ durum: 'bulunamadi' });
    expect(urller).toHaveLength(2);
  });

  it('kapanış iptali gibi kapı dışı hata yükselir', async () => {
    const { t } = kur(async () => { throw new Error('kapanis'); });
    await expect(t.topla('a.com')).rejects.toThrow('kapanis');
  });
});
