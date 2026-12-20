// İnceleme bulguları (a4) regresyonları: hedef değişimi, yanıt bütçesi, olay şeması, erişim kaybı,
// yerel yazım hatası, silinmiş hizmet/ödeme, para birimi ve taşma.
import { MusteriDetaySonucuSemasi, MusteriGuncellendiOlaySemasi, MusteriListeSonucuSemasi } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { musteriKur } from '../../src/baslat/musteri.js';
import type { Db } from '../../src/db.js';
import { MUSTERI_YANIT_BAYT_BUTCESI } from '../../src/musteri/butce.js';
import { KesitIstemcisi } from '../../src/musteri/istemci.js';
import { MusteriServisi } from '../../src/musteri/servis.js';
import type { ShowcaseAnahtarAdi } from '../../src/showcase/anahtar.js';
import { ShowcaseKesitSemasi } from '../../src/showcase/kesitSemasi.js';
import { DEFTER_TOKEN, dbKur, fixtureOku, kesitTuret, SHOWCASE_URL, sahteShowcase } from './ortak.js';

const BASLA = Date.parse('2026-11-25T09:00:00.000Z');
const M1 = '11111111-1111-4111-8111-111111111111';
const H_BIZ = '44444444-4444-4444-8444-444444444444';
const kimlik = (n: number): string => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

let db: Db;
let simdi: number;
let token: string | null;
beforeEach(() => { db = dbKur(); simdi = BASLA; token = DEFTER_TOKEN; });
afterEach(() => { vi.useRealTimers(); db.kapat(); });

const anahtarlar = { oku: (ad: ShowcaseAnahtarAdi) => (ad === 'ofis.showcase.defter' ? token : null) };

function kur(sahte = sahteShowcase()) {
  const saat = () => simdi;
  const istemci = new KesitIstemcisi({ ag: sahte.ag, anahtarlar, saat });
  const yazilan: unknown[] = [];
  const servis = new MusteriServisi({ db, istemci, saat, yayinci: { yaz: (o) => { yazilan.push(o); } } });
  return { servis, sahte, yazilan };
}

describe('müşteri yansıması dayanıklılığı', () => {
  it('hedef değişince eski hedefin satırları "kaynakta silindi" diye kalmaz', () => {
    const { servis } = kur();
    servis.depo.kesitUygula(ShowcaseKesitSemasi.parse(fixtureOku()), 'https://a.test', 1000);
    const bos = kesitTuret((k) => { k.customers = []; k.services = []; k.payments = []; k.proposals = []; }, 'b'.repeat(64));
    servis.depo.kesitUygula(ShowcaseKesitSemasi.parse(bos), 'https://b.test', 2000);
    expect(servis.depo.musteriler()).toEqual([]);
    expect(servis.depo.odemeler()).toEqual([]);
    expect(() => servis.detay({ musteriId: M1 })).toThrow('Müşteri yansımada yok');
  });

  it('büyük kesitte liste ve detay bayt bütçesinde kalır, kirpildi işaretlenir', () => {
    const uzun = 'ş'.repeat(300);
    const k = kesitTuret((h) => {
      const sablon = h.services[0];
      const odeme = h.payments[0];
      const musteri = h.customers[0];
      if (sablon === undefined || odeme === undefined || musteri === undefined) throw new Error('fixture');
      h.services = Array.from({ length: 1000 }, (_, i) => ({ ...sablon, id: kimlik(i + 1), label: uzun, provider: uzun.slice(0, 200) }));
      h.payments = Array.from({ length: 300 }, (_, i) => ({ ...odeme, id: kimlik(5000 + i), service_id: null, description: 'ç'.repeat(500) }));
      h.customers = [...h.customers, ...Array.from({ length: 600 }, (_, i) => ({
        ...musteri, id: kimlik(9000 + i), name: uzun, company: uzun, archived_at: null,
      }))];
    });
    const { servis } = kur();
    servis.depo.kesitUygula(ShowcaseKesitSemasi.parse(k), SHOWCASE_URL, BASLA);
    const detay = servis.detay({ musteriId: M1 });
    expect(Buffer.byteLength(JSON.stringify(detay))).toBeLessThanOrEqual(MUSTERI_YANIT_BAYT_BUTCESI);
    expect(detay.kirpildi).toBe(true);
    expect(detay.odemeler.length).toBeGreaterThan(0);
    expect(MusteriDetaySonucuSemasi.safeParse(detay).success).toBe(true);
    const liste = servis.liste();
    expect(Buffer.byteLength(JSON.stringify(liste))).toBeLessThanOrEqual(MUSTERI_YANIT_BAYT_BUTCESI);
    expect(liste.kirpildi).toBe(true);
    expect(MusteriListeSonucuSemasi.safeParse(liste).success).toBe(true);
  });

  it('olay şeması ad ve tutar gibi fazla alanı reddeder; servis yalnız sayı yazar', async () => {
    const taban = {
      type: 'musteri.guncellendi', ts: 1, basarili: true, degisti: true, nesil: 1,
      musteriAdedi: 1, hizmetAdedi: 0, odemeAdedi: 0, teklifAdedi: 0,
    };
    expect(MusteriGuncellendiOlaySemasi.safeParse(taban).success).toBe(true);
    expect(MusteriGuncellendiOlaySemasi.safeParse({ ...taban, ad: 'Ornek AŞ' }).success).toBe(false);
    expect(MusteriGuncellendiOlaySemasi.safeParse({ ...taban, tutar: 100 }).success).toBe(false);
    const { servis, yazilan } = kur();
    await servis.esitle();
    expect(yazilan).toHaveLength(1);
    expect(MusteriGuncellendiOlaySemasi.safeParse(yazilan[0]).success).toBe(true);
  });

  it('anahtar kalkınca zamanlayıcı ağsız durur, hata ve olay yazılmaz; denetle de durdurur', async () => {
    const { servis, sahte, yazilan } = kur();
    await servis.baslat();
    expect(servis.calisiyor).toBe(true);
    token = null;
    simdi += 61 * 60_000;
    await servis.baslat();
    expect(servis.calisiyor).toBe(false);
    expect(sahte.istekler).toHaveLength(1);
    expect(servis.depo.durum().son_hata_kodu).toBeNull();
    expect(yazilan).toHaveLength(1);

    token = DEFTER_TOKEN;
    const katman = musteriKur({ db, ag: sahteShowcase().ag, anahtarlar, yazici: { yaz: () => undefined }, saat: () => simdi });
    expect(await katman.denetle()).toBe(true);
    expect(katman.servis.calisiyor).toBe(true);
    token = null;
    expect(await katman.denetle()).toBe(false);
    expect(katman.servis.calisiyor).toBe(false);
    await katman.servis.kapat();
  });

  it('başka hedefin taze çekimi ve 429 beklemesi yeni hedefi bekletmez', async () => {
    const { servis, sahte } = kur();
    await servis.esitle();
    db.run("UPDATE yansima_durumu SET hedef = 'https://eski.test', sonraki_izinli_at = ?", simdi + 600_000);
    await servis.baslat();
    expect(sahte.istekler).toHaveLength(2);
    servis.durdur();

    db.run("UPDATE yansima_durumu SET hedef = ?, sonraki_izinli_at = ?", SHOWCASE_URL, simdi + 600_000);
    await servis.esitle();
    expect(sahte.istekler).toHaveLength(2);
    servis.hedefDegisti();
    expect(servis.depo.durum().sonraki_izinli_at).toBeNull();
    await servis.esitle();
    expect(sahte.istekler).toHaveLength(3);
  });

  it('yerel yazım hatası eski nesli korur, durumu eski ve yerel_yazim yapar, olay gider', async () => {
    const { servis, sahte, yazilan } = kur();
    await servis.esitle();
    sahte.yanit({ govde: kesitTuret((k) => { k.proposals = []; }, 'c'.repeat(64)) });
    const gercek = db.run.bind(db);
    const casus = vi.spyOn(db, 'run').mockImplementation((sql, ...p) => {
      if (sql.startsWith('UPDATE teklif_yansima')) throw new Error('disk dolu');
      return gercek(sql, ...p);
    });
    const sonuc = await servis.esitle();
    casus.mockRestore();
    expect(sonuc).toMatchObject({ durum: 'eski', nesil: 1, degisti: false, sonHata: { kod: 'yerel_yazim' } });
    expect(yazilan.at(-1)).toMatchObject({ basarili: false, degisti: false });
    expect(servis.liste().musteriler).toHaveLength(1);
  });

  it('kaynakta silinen hizmet ödeme yönü vermez; silinmiş ödemeler güncel açık ödemenin önüne geçmez', () => {
    const { servis } = kur();
    servis.depo.kesitUygula(ShowcaseKesitSemasi.parse(fixtureOku()), SHOWCASE_URL, 1000);
    expect(servis.odemeYonu(H_BIZ)).toBe('tahsil_et');
    const eskiOdemeler = kesitTuret((k) => {
      const o = k.payments[0];
      if (o === undefined) throw new Error('fixture');
      k.payments = Array.from({ length: 300 }, (_, i) => ({ ...o, id: kimlik(100 + i), service_id: null, due_date: '2026-01-01' }));
    }, 'd'.repeat(64));
    servis.depo.kesitUygula(ShowcaseKesitSemasi.parse(eskiOdemeler), SHOWCASE_URL, 2000);
    const guncel = kesitTuret((k) => {
      k.services = k.services.filter((h) => h.id !== H_BIZ);
      const o = k.payments[0];
      if (o === undefined) throw new Error('fixture');
      k.payments = [{ ...o, service_id: null, due_date: '2027-06-01' }];
    }, 'e'.repeat(64));
    servis.depo.kesitUygula(ShowcaseKesitSemasi.parse(guncel), SHOWCASE_URL, 3000);
    expect(servis.odemeYonu(H_BIZ)).toBeUndefined();
    const detay = servis.detay({ musteriId: M1 });
    expect(detay.odemeler[0]).toMatchObject({ vade: '2027-06-01', kaynaktaSilindi: false });
  });

  it('TRY/USD/EUR dışı tutar "eksik" sayılmaz; güvenli tamsayıyı aşan toplam RPC şemasını bozmaz', () => {
    const k = kesitTuret((h) => {
      const o = h.payments[0];
      if (o === undefined) throw new Error('fixture');
      h.payments = [
        { ...o, id: kimlik(1), currency: 'GBP', amount_minor: 5000 },
        ...Array.from({ length: 901 }, (_, i) => ({ ...o, id: kimlik(10 + i), amount_minor: 10_000_000_000_000 })),
      ];
    });
    const { servis } = kur();
    servis.depo.kesitUygula(ShowcaseKesitSemasi.parse(k), SHOWCASE_URL, BASLA);
    const liste = servis.liste();
    expect(MusteriListeSonucuSemasi.safeParse(liste).success).toBe(true);
    const alacak = liste.musteriler.find((m) => m.id === M1)?.acikAlacak;
    expect(alacak?.digerParaAdedi).toBe(1);
    expect(Number.isSafeInteger(alacak?.TRY.toplamKurus)).toBe(true);
    expect((alacak?.TRY.adet ?? 0) + (alacak?.eksikTutarAdedi ?? 0)).toBe(901);
  });
});
