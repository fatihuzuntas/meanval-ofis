import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KesifTasiyiciGirdisi } from '../../src/ag/kesifKapisi.js';
import { kurGetiricisi } from '../../src/baslat/bakim.js';
import type { Db } from '../../src/db.js';
import { KurServisi, type KurGetirici } from '../../src/kur/servis.js';
import { TCMB_KOKU, tcmbAdresi } from '../../src/kur/tcmb.js';
import { dbKur } from '../musteri/ortak.js';

const ani = (gun: string, saat = '06:00'): number => Date.parse(`${gun}T${saat}:00.000Z`);

function bulten(gun: string, usd: string, eur = '58.1000'): Uint8Array {
  const [y, a, g] = gun.split('-');
  return new TextEncoder().encode(`<?xml version="1.0" encoding="UTF-8"?>
<Tarih_Date Tarih="${g}.${a}.${y}" Date="${a}/${g}/${y}" Bulten_No="2026/1">
<Currency CrossOrder="0" Kod="USD" CurrencyCode="USD"><Unit>1</Unit><ForexSelling>${usd}</ForexSelling></Currency>
<Currency CrossOrder="9" Kod="EUR" CurrencyCode="EUR"><Unit>1</Unit><ForexSelling>${eur}</ForexSelling></Currency>
</Tarih_Date>`);
}

/** Gün → kur dizgesi; yoksa 404; `hata` kümesindeki gün ağ hatası. */
function sahteAg(bultenler: Record<string, string>, hata: ReadonlySet<string> = new Set()) {
  const istenen: string[] = [];
  const getir = vi.fn<KurGetirici>(async (url) => {
    const gun = Object.keys(bultenler).find((g) => tcmbAdresi(g) === url) ?? [...hata].find((g) => tcmbAdresi(g) === url);
    istenen.push(url);
    if (gun !== undefined && hata.has(gun)) throw new Error('ağ yok');
    const kur = gun === undefined ? undefined : bultenler[gun];
    return kur === undefined ? { durum: 404, govde: new Uint8Array() } : { durum: 200, govde: bulten(gun ?? '', kur) };
  });
  return { getir, istenen };
}

let db: Db | undefined;
afterEach(() => { db?.kapat(); db = undefined; });

describe('KurServisi', () => {
  it('pazartesi için cuma bülteni; hafta sonu istenmez, önbellek ikinci kez ağa çıkmaz', async () => {
    db = dbKur();
    const ag = sahteAg({ '2026-11-27': '50.6286' });
    const kur = new KurServisi(db, ag.getir, () => ani('2026-11-30'));
    expect(kur.gecerli('USD', '2026-11-30')).toBeNull();
    expect(await kur.hazirla('2026-11-30')).toBe(true);
    expect(ag.istenen).toEqual([tcmbAdresi('2026-11-27')]);
    expect(kur.gecerli('USD', '2026-11-30')).toEqual({ kurE4: 506286, bultenGunu: '2026-11-27', kaynak: 'tcmb', eski: false });
    expect(kur.gecerli('EUR', '2026-11-30')?.kurE4).toBe(581000);
    expect(kur.gecerli('TRY', '2026-11-30')).toBeNull();
    // Bülten günü kendi günü için geçerli değil (o günden önceki son bülten).
    expect(kur.gecerli('USD', '2026-11-27')).toBeNull();
    expect(await kur.hazirla('2026-11-30')).toBe(true);
    expect(ag.getir).toHaveBeenCalledTimes(1);
  });

  it('404 (tatil) günü geri yürür; biçim bozuksa durur', async () => {
    db = dbKur();
    const ag = sahteAg({ '2026-12-30': '51.0000' });
    const kur = new KurServisi(db, ag.getir);
    expect(await kur.hazirla('2027-01-04')).toBe(true);
    expect(ag.istenen).toEqual([tcmbAdresi('2027-01-01'), tcmbAdresi('2026-12-31'), tcmbAdresi('2026-12-30')]);
    // Dört günden eski bülten `eski` işaretlenir.
    expect(kur.gecerli('USD', '2027-01-03')).toMatchObject({ bultenGunu: '2026-12-30', eski: false });
    expect(kur.gecerli('USD', '2027-01-04')).toMatchObject({ bultenGunu: '2026-12-30', eski: true });
    const bozuk = new KurServisi(db, async () => ({ durum: 200, govde: new TextEncoder().encode('<html/>') }));
    expect(await bozuk.hazirla('2027-02-03')).toBe(false);
  });

  it('ağ hatasında durur, önbellekteki eski kur kalır ve `eski` işaretlenir', async () => {
    db = dbKur();
    const once = sahteAg({ '2026-11-20': '50.4936' });
    expect(await new KurServisi(db, once.getir).hazirla('2026-11-21')).toBe(true);
    const ag = sahteAg({}, new Set(['2026-11-26']));
    const kur = new KurServisi(db, ag.getir);
    expect(await kur.hazirla('2026-11-27')).toBe(false);
    expect(ag.getir).toHaveBeenCalledTimes(1);
    expect(kur.gecerli('USD', '2026-11-27')).toEqual({ kurE4: 504936, bultenGunu: '2026-11-20', kaynak: 'tcmb', eski: true });
    // 14 günden eski bülten geçerli sayılmaz.
    expect(kur.gecerli('USD', '2026-12-05')).toBeNull();
  });

  it('döviz portföyü yoksa taşıyıcı hiç çağrılmaz; günde ikiden fazla deneme yok', async () => {
    db = dbKur();
    const ag = sahteAg({}, new Set(['2026-11-24']));
    let simdi = ani('2026-11-25', '06:00');
    const kur = new KurServisi(db, ag.getir, () => simdi);
    expect(await kur.gunluk(simdi, false)).toBe(false);
    expect(ag.getir).not.toHaveBeenCalled();
    expect(await kur.gunluk(simdi, true)).toBe(false);
    expect(await kur.gunluk(simdi + 60_000, true)).toBe(false);
    expect(ag.getir).toHaveBeenCalledTimes(1);
    for (let saat = 1; saat <= 6; saat += 1) {
      simdi = ani('2026-11-25', '06:00') + saat * 3_600_000;
      await kur.gunluk(simdi, true);
    }
    expect(ag.getir).toHaveBeenCalledTimes(2);
    expect(db.get('SELECT deneme_gunu, deneme_adedi FROM kur_durumu')).toEqual({ deneme_gunu: '2026-11-25', deneme_adedi: 2 });
    const ertesi = new KurServisi(db, sahteAg({ '2026-11-25': '50.6441' }).getir, () => ani('2026-11-26'));
    expect(await ertesi.gunluk(ani('2026-11-26'), true)).toBe(true);
    expect(ertesi.liste()).toMatchObject({ gizli: false, sonBasariliGun: '2026-11-26' });
    // Son iş gününün bülteni varken ağa çıkılmaz.
    expect(await ertesi.gunluk(ani('2026-11-26', '12:00'), true)).toBe(false);
  });

  it('ağ kapalı (null) servis yalnız önbellekten çalışır', async () => {
    db = dbKur();
    const kur = new KurServisi(db, null);
    expect(await kur.hazirla('2026-11-30')).toBe(false);
    expect(await kur.gunluk(ani('2026-11-30'), true)).toBe(false);
  });

  it('elle kur TCMB satırını ezmez, yalnız kendi gününde kazanır ve listede görünür', async () => {
    db = dbKur();
    const kur = new KurServisi(db, sahteAg({ '2026-11-24': '50.6286' }).getir, () => 1_000);
    await kur.hazirla('2026-11-25');
    kur.elleKaydet('USD', '2026-11-24', 505000);
    kur.elleKaydet('TRY', '2026-11-24', 505000);
    expect(kur.gecerli('USD', '2026-11-24')).toEqual({ kurE4: 505000, bultenGunu: '2026-11-24', kaynak: 'elle', eski: false });
    // Ertesi gün TCMB kuralı: elle kur sonraki günlere taşınmaz.
    expect(kur.gecerli('USD', '2026-11-25')).toEqual({ kurE4: 506286, bultenGunu: '2026-11-24', kaynak: 'tcmb', eski: false });
    const l = kur.liste();
    expect(l.kurlar.filter((s) => s.para === 'USD')).toEqual([
      { para: 'USD', gun: '2026-11-24', kaynak: 'elle', kurE4: 505000, cekildiAt: 1_000 },
      { para: 'USD', gun: '2026-11-24', kaynak: 'tcmb', kurE4: 506286, cekildiAt: 1_000 },
    ]);
    expect(l.kurlar).toHaveLength(3);
  });

  it('cuma elle kuru pazartesinin TCMB kurunu ezmez; aynı günün ikinci ödemesi elle kuru görür', async () => {
    db = dbKur();
    const kur = new KurServisi(db, sahteAg({ '2026-11-26': '50.5000', '2026-11-27': '50.6286' }).getir, () => 1_000);
    await kur.hazirla('2026-11-30');
    await kur.hazirla('2026-11-27');
    kur.elleKaydet('USD', '2026-11-27', 480000);
    for (const gun of ['2026-11-28', '2026-11-29', '2026-11-30']) {
      expect(kur.gecerli('USD', gun)).toMatchObject({ kurE4: 506286, bultenGunu: '2026-11-27', kaynak: 'tcmb' });
    }
    expect(kur.gecerli('USD', '2026-11-27')).toMatchObject({ kurE4: 480000, bultenGunu: '2026-11-27', kaynak: 'elle' });
  });

  it('geç gelen makbuz aynı güne sonra onaylanmış elle kuru ezmez', () => {
    db = dbKur();
    const kur = new KurServisi(db, null, () => 9_000);
    kur.elleKaydet('USD', '2027-01-04', 600000, 2_000);
    kur.elleKaydet('USD', '2027-01-04', 500000, 1_000);
    expect(kur.gecerli('USD', '2027-01-04')?.kurE4).toBe(600000);
    kur.elleKaydet('USD', '2027-01-04', 610000, 3_000);
    expect(kur.gecerli('USD', '2027-01-04')?.kurE4).toBe(610000);
  });

  it('EUR satırı eksik bülten önbellekte tam sayılmaz; düzeltilmiş bülten yeniden çekilir', async () => {
    db = dbKur();
    let eurVar = false;
    const istenen: string[] = [];
    const kur = new KurServisi(db, async (url) => {
      istenen.push(url);
      if (url !== tcmbAdresi('2026-11-26')) return { durum: 404, govde: new Uint8Array() };
      const xml = new TextDecoder().decode(bulten('2026-11-26', '50.6000', '58.9000'));
      return { durum: 200, govde: new TextEncoder().encode(eurVar ? xml : xml.replace(/<Currency CrossOrder="9"[^]*?<\/Currency>/, '')) };
    });
    expect(await kur.hazirla('2026-11-27')).toBe(true);
    expect(kur.gecerli('EUR', '2026-11-27')).toBeNull();
    eurVar = true;
    expect(await kur.hazirla('2026-11-27')).toBe(true);
    expect(istenen).toHaveLength(2);
    expect(kur.gecerli('EUR', '2026-11-27')).toMatchObject({ kurE4: 589000, bultenGunu: '2026-11-26' });
  });

  it('guncelMi: arada çekilemeyen iş günü bülteni varsa eski bülten güncel değil; 404 (tatil) günleri sayılmaz', async () => {
    db = dbKur();
    const once = sahteAg({ '2026-11-23': '50.4000' });
    await new KurServisi(db, once.getir).hazirla('2026-11-24');
    const ag = sahteAg({}, new Set(['2026-11-25']));
    const kur = new KurServisi(db, ag.getir);
    expect(await kur.hazirla('2026-11-26')).toBe(false);
    const k = kur.gecerli('USD', '2026-11-26');
    if (k === null) throw new Error('Kur bekleniyordu');
    expect(k).toMatchObject({ bultenGunu: '2026-11-23', eski: false });
    expect(kur.guncelMi(k, '2026-11-26')).toBe(false);
    expect(kur.guncelMi(k, '2026-11-24')).toBe(true);
    const tatil = new KurServisi(db, sahteAg({}).getir);
    expect(await tatil.hazirla('2026-11-26')).toBe(true);
    expect(tatil.guncelMi(k, '2026-11-26')).toBe(true);
    expect(kur.guncelMi({ ...k, kaynak: 'elle' }, '2026-11-26')).toBe(true);
  });
});

describe('kur getiricisi', () => {
  it('yalnız TCMB köküne sırsız XML GET; yönlendirme izlenmez', async () => {
    const girdiler: KesifTasiyiciGirdisi[] = [];
    const getir = kurGetiricisi({
      cozumle: async () => ['93.184.216.34'],
      tasiyici: async (g) => {
        girdiler.push(g);
        return g.url.pathname.endsWith('20112026.xml')
          ? { durum: 200, konum: null, retryAfter: null, govde: bulten('2026-11-20', '50.4936') }
          : { durum: 302, konum: `${TCMB_KOKU}baska.xml`, retryAfter: null, govde: new Uint8Array() };
      },
    });
    if (getir === null) throw new Error('Getirici eksik');
    expect((await getir(tcmbAdresi('2026-11-20'))).durum).toBe(200);
    expect(girdiler[0]?.basliklar).toEqual({ accept: 'application/xml', 'user-agent': 'kur-istemcisi' });
    expect(girdiler[0]?.url.search).toBe('');
    await expect(getir(tcmbAdresi('2026-11-19'))).rejects.toMatchObject({ kod: 'yonlendirme' });
    await expect(getir('https://example.com/kurlar/x.xml')).rejects.toMatchObject({ kod: 'izinsiz_hedef' });
    expect(kurGetiricisi({ kapali: true })).toBeNull();
  });
});
