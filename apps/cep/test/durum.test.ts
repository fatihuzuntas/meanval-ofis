import { ROLE_YOLLARI, TelYukSemasi, zarfAc, ZarfSemasi, type IsListeYuku, type KotaOzetYuku, type MacYuk } from '@ofis/mobil-protokol';
import { describe, expect, it } from 'vitest';
import { CepIstemcisi } from '../src/bilesenler/CepIstemcisi.js';
import { onbellekAnahtariUret } from '../src/cekirdek/anahtarlar.js';
import { BellekDepo } from '../src/cekirdek/depo.js';
import {
  BOS_ANLIK,
  gidenDurumuUygula,
  hassasGorunurMu,
  isKartiEkle,
  isYanitiEkle,
  macYukUygula,
  TAZELIK_MS,
  type CepAnlik,
} from '../src/cekirdek/durum.js';
import { masaYanitiEkle } from '../src/cekirdek/masaIsleri.js';
import { kaliciDilimYaz, kaliciDurumYukle, SifreliOnbellek } from '../src/cekirdek/onbellek.js';
import { bugunPaketi, ElleSaat, eslenmisDepo, jsonYanit, macKur, ROLE, SahteRole, SahteWs } from './sahte.js';

const SIMDI = 1_800_000_000_000;
const DK = 60_000;

describe('kayıt modu tazeliği', () => {
  const temel: CepAnlik = { ...BOS_ANLIK, hazir: true };

  it('Mac çevrimdışı ve son acik:false 16 dk önce → hassas alanlar gizli', () => {
    const a = { ...temel, mac: { cevrimici: false, sonGorulme: SIMDI - 16 * DK }, kayit: { acik: false, sonKapali: SIMDI - 16 * DK } };
    expect(hassasGorunurMu(a, SIMDI)).toBe(false);
  });

  it('son acik:false 15 dk içinde ya da Mac çevrimiçi → görünür', () => {
    expect(hassasGorunurMu({ ...temel, kayit: { acik: false, sonKapali: SIMDI - TAZELIK_MS + 1 } }, SIMDI)).toBe(true);
    expect(hassasGorunurMu({ ...temel, mac: { cevrimici: true, sonGorulme: null } }, SIMDI)).toBe(true);
    expect(hassasGorunurMu(temel, SIMDI)).toBe(false);
  });

  it('kayıt modu açıkken Mac çevrimiçi olsa da gizli', () => {
    expect(hassasGorunurMu({ ...temel, mac: { cevrimici: true, sonGorulme: null }, kayit: { acik: true, sonKapali: SIMDI } }, SIMDI)).toBe(false);
  });

  it('kayit.modu acik:true hassas durumu ve önbelleği siler; acik:false tazelik zamanını yazar', async () => {
    const depo = new BellekDepo();
    const onbellek = new SifreliOnbellek(depo, await onbellekAnahtariUret());
    let a: CepAnlik = macYukUygula(temel, bugunPaketi(0), SIMDI)?.anlik ?? temel;
    await kaliciDilimYaz(onbellek, a, 'bugun');
    expect(depo.onbellek.has('bugun')).toBe(true);
    const kapali = macYukUygula(a, { tur: 'kayit.modu', modRev: 1, acik: false }, SIMDI);
    expect(kapali?.anlik.kayit).toEqual({ acik: false, sonKapali: SIMDI });
    a = kapali?.anlik ?? a;
    const acik = macYukUygula(a, { tur: 'kayit.modu', modRev: 2, acik: true }, SIMDI + 1);
    expect(acik?.hassasSil).toBe(true);
    expect(acik?.anlik.bugun).toBeNull();
    expect(acik?.anlik.kayit.acik).toBe(true);
    await onbellek.hassasSil();
    expect(depo.onbellek.has('bugun')).toBe(false);
    // Kayıt modundan önceki modRev'li paket artık atılır.
    expect(macYukUygula(acik?.anlik ?? a, bugunPaketi(1), SIMDI + 2)).toBeNull();
  });
});

describe('kayıt modu: tazelik imzalı zamandan, iş kartları maskeli', () => {
  const temel: CepAnlik = { ...BOS_ANLIK, hazir: true };

  it('geç ulaşan acik:false tazeliği Mac zarf zamanından başlatır (yeni pencere açmaz)', () => {
    const geci = macYukUygula(temel, { tur: 'kayit.modu', modRev: 1, acik: false }, SIMDI, SIMDI - 3 * 60 * DK);
    expect(geci?.anlik.kayit).toEqual({ acik: false, sonKapali: SIMDI - 3 * 60 * DK });
    expect(hassasGorunurMu(geci?.anlik ?? temel, SIMDI)).toBe(false);
  });

  it('ileri tarihli imza tazeliği uzatmaz; eski zarf yeni kapanışı geri almaz', () => {
    const ileri = macYukUygula(temel, { tur: 'kayit.modu', modRev: 1, acik: false }, SIMDI, SIMDI + 4 * DK);
    expect(ileri?.anlik.kayit.sonKapali).toBe(SIMDI);
    const a = { ...temel, modRev: 1, kayit: { acik: false, sonKapali: SIMDI - DK } };
    const eski = macYukUygula(a, { tur: 'kayit.modu', modRev: 1, acik: false }, SIMDI, SIMDI - 30 * DK);
    expect(eski?.anlik.kayit.sonKapali).toBe(SIMDI - DK);
  });

  it('acik:true eski iş kartlarının metin, başlık, proje, olay ve sonucunu siler; önbelleğe maskeli yazılır', async () => {
    const depo = new BellekDepo();
    const onbellek = new SifreliOnbellek(depo, await onbellekAnahtariUret());
    let a = isKartiEkle(temel, {
      islemId: 'k'.repeat(22),
      metin: 'Acme Ltd faturasını hazırla',
      projeId: 'acme',
      durum: 'bitti',
      gorevId: 'g1',
      baslik: 'Acme faturası',
      olaylar: [{ ts: 1, tur: 'adim', ozet: 'Acme' }],
      ozet: 'Acme raporu hazır',
      mesaj: 'Acme',
      olusturuldu: 1,
      guncellendi: 2,
    });
    a = { ...a, islemler: { x: { tur: 'is.gonder', durum: 'ret', mesaj: 'Acme', zaman: 1 } } };
    const s = macYukUygula(a, { tur: 'kayit.modu', modRev: 1, acik: true }, SIMDI);
    expect(s?.dilimler).toContain('isler');
    const kart = s?.anlik.isler[0];
    expect(kart).toMatchObject({ islemId: 'k'.repeat(22), metin: '', durum: 'bitti', gorevId: 'g1', gizli: true, olaylar: [] });
    expect(JSON.stringify(s?.anlik.isler)).not.toContain('Acme');
    expect(JSON.stringify(s?.anlik.islemler)).not.toContain('Acme');
    for (const d of s?.dilimler ?? []) await kaliciDilimYaz(onbellek, s?.anlik ?? a, d);
    const geri = await kaliciDurumYukle(onbellek);
    expect(JSON.stringify(geri.isler)).not.toContain('Acme');
  });

  it('kayıt modu açıkken önbellekte maskesiz kart kalmışsa yüklerken maskelenir', async () => {
    const depo = new BellekDepo();
    const onbellek = new SifreliOnbellek(depo, await onbellekAnahtariUret());
    const a = isKartiEkle({ ...temel, kayit: { acik: true, sonKapali: null } }, {
      islemId: 'm'.repeat(22),
      metin: 'Acme işi',
      durum: 'calisiyor',
      olaylar: [],
      olusturuldu: 1,
      guncellendi: 1,
    });
    for (const d of ['meta', 'isler'] as const) await kaliciDilimYaz(onbellek, a, d);
    const geri = await kaliciDurumYukle(onbellek);
    expect(geri.isler?.[0]).toMatchObject({ metin: '', gizli: true, durum: 'calisiyor' });
  });
});

describe('durum ve önbellek', () => {
  it('önbellek şifreli yazılır, geri okunur; Mac varlığı çevrimdışı başlar', async () => {
    const depo = new BellekDepo();
    const onbellek = new SifreliOnbellek(depo, await onbellekAnahtariUret());
    let a: CepAnlik = { ...BOS_ANLIK, mac: { cevrimici: true, sonGorulme: SIMDI } };
    a = macYukUygula(a, bugunPaketi(3), SIMDI)?.anlik ?? a;
    a = isKartiEkle(a, { islemId: 'x'.repeat(22), metin: 'gizli iş', durum: 'telefonda', olaylar: [], olusturuldu: 1, guncellendi: 1 });
    for (const d of ['meta', 'bugun', 'isler'] as const) await kaliciDilimYaz(onbellek, a, d);
    expect(JSON.stringify([...depo.onbellek.values()])).not.toContain('Kardiyoloji');
    expect(JSON.stringify([...depo.onbellek.values()])).not.toContain('gizli iş');
    const geri = await kaliciDurumYukle(onbellek);
    expect(geri.bugun?.takvim[0]?.baslik).toBe('Kardiyoloji');
    expect(geri.isler?.[0]?.metin).toBe('gizli iş');
    expect(geri.modRev).toBe(3);
    expect(geri.mac).toEqual({ cevrimici: false, sonGorulme: SIMDI });
  });

  it('bozuk önbellek kaydı silinir', async () => {
    const depo = new BellekDepo();
    const onbellek = new SifreliOnbellek(depo, await onbellekAnahtariUret());
    await depo.onbellekYaz('bugun', { iv: 'AAAAAAAAAAAAAAAA', veri: 'AAAA' });
    expect((await kaliciDurumYukle(onbellek)).bugun).toBeNull();
    expect(depo.onbellek.has('bugun')).toBe(false);
  });

  it('giden durumu: rolede yalnız telefondayken, süresi doldu son durumu ezmez', () => {
    let a = isKartiEkle(BOS_ANLIK, { islemId: 'a'.repeat(22), metin: 'm', durum: 'telefonda', olaylar: [], olusturuldu: 1, guncellendi: 1 });
    a = gidenDurumuUygula(a, 'a'.repeat(22), 'rolede', 2);
    expect(a.isler[0]?.durum).toBe('rolede');
    a = { ...a, isler: a.isler.map((k) => ({ ...k, durum: 'bitti' as const })) };
    expect(gidenDurumuUygula(a, 'a'.repeat(22), 'suresi_doldu', 3).isler[0]?.durum).toBe('bitti');
  });
});

describe('bitmiş işe yanıt', () => {
  const kart = { islemId: 'k'.repeat(22), metin: 'Kayıt akışı', durum: 'bitti' as const, gorevId: 'g1', ozet: 'Hangi seçenek?', olaylar: [], olusturuldu: 1, guncellendi: SIMDI };
  const durum = (asama: 'calisiyor' | 'planlandi', guncellendi: number) => ({
    tur: 'is.durum' as const, modRev: 0, islemId: kart.islemId, gorevId: 'g1', asama, guncellendi,
  });
  const temel = isKartiEkle({ ...BOS_ANLIK, hazir: true }, kart);

  it('yanıt karta ve işlem kayıtlarına eklenir; daha yeni is.durum kartı yeniden açar, önceki sonuç kalır', () => {
    let a = isYanitiEkle(temel, kart.islemId, 'y'.repeat(22), '1. seçenek', SIMDI + 1);
    expect(a.isler[0]?.yanitlar).toEqual([{ islemId: 'y'.repeat(22), metin: '1. seçenek', zaman: SIMDI + 1 }]);
    expect(a.islemler['y'.repeat(22)]).toMatchObject({ tur: 'is.yanitla', durum: 'gonderiliyor' });
    a = macYukUygula(a, durum('calisiyor', SIMDI + 5), SIMDI + 5)?.anlik ?? a;
    expect(a.isler[0]).toMatchObject({ durum: 'calisiyor', ozet: 'Hangi seçenek?' });
  });

  it('bitişten eski is.durum bitmiş kartı geri açmaz; ret kartı hiç açılmaz', () => {
    const eski = macYukUygula(temel, durum('calisiyor', SIMDI - 1), SIMDI)?.anlik ?? temel;
    expect(eski.isler[0]?.durum).toBe('bitti');
    const ret = isKartiEkle({ ...BOS_ANLIK, hazir: true }, { ...kart, durum: 'ret', kod: 'proje_yok' });
    const sonra = macYukUygula(ret, durum('planlandi', SIMDI + 5), SIMDI + 5)?.anlik ?? ret;
    expect(sonra.isler[0]).toMatchObject({ durum: 'ret', kod: 'proje_yok' });
  });

  it('is.sonuc soruyu karta yazar, sorusuz sonuç eskisini siler; yeniden açılınca soru düşer', () => {
    const soru = { sorular: [{ soru: 'Hangi?', coklu: false, secenekler: [{ etiket: 'A' }] }] };
    const sonuc = (bitti: number, ek = {}) => ({ tur: 'is.sonuc' as const, modRev: 0, islemId: kart.islemId, gorevId: 'g1', durum: 'bitti' as const, ozet: 'x', bitti, ...ek });
    let a = macYukUygula(temel, sonuc(SIMDI + 1, { soru }), SIMDI)?.anlik ?? temel;
    expect(a.isler[0]?.soru).toEqual(soru);
    a = macYukUygula(a, durum('calisiyor', SIMDI + 5), SIMDI + 5)?.anlik ?? a;
    expect(a.isler[0]?.soru).toBeUndefined();
    a = macYukUygula(a, sonuc(SIMDI + 9, { soru }), SIMDI + 9)?.anlik ?? a;
    a = macYukUygula(a, sonuc(SIMDI + 10), SIMDI + 10)?.anlik ?? a;
    expect(a.isler[0]).not.toHaveProperty('soru');
  });

  it('yanıtlar şifreli önbellekte saklanır', async () => {
    const depo = new BellekDepo();
    const onbellek = new SifreliOnbellek(depo, await onbellekAnahtariUret());
    const a = isYanitiEkle(temel, kart.islemId, 'y'.repeat(22), 'devam', SIMDI);
    await kaliciDilimYaz(onbellek, a, 'isler');
    const yuklenen = await kaliciDurumYukle(onbellek);
    expect(yuklenen.isler?.[0]?.yanitlar).toEqual([{ islemId: 'y'.repeat(22), metin: 'devam', zaman: SIMDI }]);
  });
});

describe('masaüstü işi ve kota', () => {
  const liste: IsListeYuku = {
    tur: 'is.liste', modRev: 1, rev: 7,
    isler: [{ gorevId: 'g1', asama: 'bitti', gizli: false, baslik: 'Masaüstü işi', olusturuldu: 1, guncellendi: 2 }],
  };
  const kota: KotaOzetYuku = {
    tur: 'kota.ozet', modRev: 1, rev: 3, guncellendi: SIMDI,
    hesaplar: [{ id: 'claude-1', saglayici: 'claude', saglik: 'hazir', limitBitis: null, bayat: false, pencereler: [] }],
  };
  const olaylar = [{ ts: SIMDI, tur: 'adim', ozet: 'Canlı olay' }];
  const olay = { tur: 'is.olay', modRev: 1, gorevId: 'g1', olaylar } as const;
  const temel = macYukUygula(BOS_ANLIK, liste, SIMDI)?.anlik ?? BOS_ANLIK;

  it('liste ve kota ayrı dilimlere gider, masaüstünün canlı olayı telefon kartına da uygulanır', () => {
    expect(macYukUygula(BOS_ANLIK, liste, SIMDI)).toMatchObject({ anlik: { modRev: 1, masa: { liste } }, dilimler: ['meta', 'masa'] });
    expect(macYukUygula(temel, kota, SIMDI)).toMatchObject({ anlik: { kota }, dilimler: ['kota'] });
    const kotali = macYukUygula(temel, kota, SIMDI)?.anlik ?? temel;
    expect(macYukUygula(kotali, { ...kota, rev: 2 }, SIMDI)).toBeNull();
    expect(macYukUygula(temel, { ...liste, rev: 6, isler: [] }, SIMDI)).toBeNull();
    const a = isKartiEkle(temel, { islemId: 'k1', gorevId: 'g1', metin: '', durum: 'calisiyor', olaylar: [], olusturuldu: 1, guncellendi: 2 });
    expect(macYukUygula(a, olay, SIMDI)).toMatchObject({
      anlik: { masa: { olaylar: { g1: olaylar } }, isler: [{ olaylar }] }, dilimler: ['isler', 'masa'],
    });
    expect(macYukUygula(temel, { ...olay, gorevId: 'yok' }, SIMDI)?.anlik).toBe(temel);
  });

  it('kayıt modu masa içeriğini siler, önceki modRev ile gelen yükleri atar, güncel listeyi içeriksiz uygular', () => {
    const olayli = macYukUygula(temel, olay, SIMDI)?.anlik ?? temel;
    const a = { ...olayli, masa: masaYanitiEkle(olayli.masa, 'g1', 'y1', 'Devam', SIMDI) };
    const s = macYukUygula(a, { tur: 'kayit.modu', modRev: 2, acik: true }, SIMDI);
    expect(s).toMatchObject({
      anlik: { masa: { liste: null, olaylar: {}, yanitlar: { g1: [{ metin: '' }] } } },
      dilimler: ['meta', 'isler', 'masa'], hassasSil: true,
    });
    const gizli = s?.anlik ?? a;
    for (const yuk of [liste, kota, olay]) expect(macYukUygula(gizli, yuk, SIMDI)).toBeNull();
    // Kayıt modunda güncel liste içeriksiz uygulanır: iş görünür ve durdurulabilir kalır, başlık saklanmaz.
    const kayitli = macYukUygula(gizli, { ...liste, rev: 8, modRev: 2 }, SIMDI);
    expect(kayitli?.anlik.masa.liste?.isler).toEqual([{ gorevId: 'g1', asama: 'bitti', olusturuldu: 1, guncellendi: 2, gizli: true }]);
    expect(JSON.stringify(kayitli)).not.toContain('Masaüstü işi');
    expect(macYukUygula(gizli, { ...olay, modRev: 2 }, SIMDI)?.anlik.masa).toBe(gizli.masa);
  });

  it('masa ve kota şifreli saklanır, açılışta şema ve kayıt modu uygulanır', async () => {
    const depo = new BellekDepo();
    const onbellek = new SifreliOnbellek(depo, await onbellekAnahtariUret());
    const a = { ...temel, masa: masaYanitiEkle(temel.masa, 'g1', 'y1', 'Devam', SIMDI), kota };
    for (const d of ['meta', 'masa', 'kota'] as const) await kaliciDilimYaz(onbellek, a, d);
    expect(JSON.stringify([...depo.onbellek.values()])).not.toMatch(/Masaüstü işi|Devam|claude-1/);
    expect(await kaliciDurumYukle(onbellek)).toMatchObject({ masa: a.masa, kota });
    await kaliciDilimYaz(onbellek, { ...a, kayit: { acik: true, sonKapali: null } }, 'meta');
    expect(await kaliciDurumYukle(onbellek)).toMatchObject({ masa: { liste: null, olaylar: {}, yanitlar: { g1: [{ metin: '' }] } }, kota });
    await onbellek.hassasSil();
    expect(await depo.onbellekAl('masa')).toBeNull();
    await onbellek.yaz('masa', { ...a.masa, yanitlar: { g1: [{ metin: 7 }] } });
    await onbellek.yaz('kota', { ...kota, hesaplar: [{ id: 'claude-1' }] });
    expect((await kaliciDurumYukle(onbellek)).kota).toBeNull();
    expect(await depo.onbellekAl('masa')).toBeNull();
    expect(await depo.onbellekAl('kota')).toBeNull();
  });

  it('kayıt modu şifreleme sırasında açılırsa eski masa yazımı içeriği geri getirmez', async () => {
    const depo = new BellekDepo();
    let guncel = temel;
    const onbellek = new SifreliOnbellek(depo, await onbellekAnahtariUret(), () => guncel.masa);
    const eskiYazim = kaliciDilimYaz(onbellek, temel, 'masa');
    guncel = macYukUygula(temel, { tur: 'kayit.modu', modRev: 2, acik: true }, SIMDI)?.anlik ?? temel;
    await onbellek.hassasSil();
    await kaliciDilimYaz(onbellek, guncel, 'masa');
    await eskiYazim;
    expect((await kaliciDurumYukle(onbellek)).masa).toEqual({ liste: null, olaylar: {}, yanitlar: {} });
  });

  it('istemci durdurma ve masa yanıtını (gördüğü güncellemeyle, fotoğrafsız) kuyruklar, yanıt ile işlemi kalıcı duruma yazar', async () => {
    const mac = await macKur();
    const { depo, tel } = await eslenmisDepo(mac);
    const zaman = new ElleSaat();
    const role = new SahteRole().yol('POST', ROLE_YOLLARI.zarf, (i) => jsonYanit({ alindi: ZarfSemasi.parse(JSON.parse(i.govde)).id }));
    const istemci = new CepIstemcisi({ depo, fetch: role.fetch, wsFabrikasi: (u) => new SahteWs(u), zaman, saat: zaman.saat, kok: ROLE });
    const anahtar = await depo.onbellekAnahtariAl();
    if (anahtar === null) throw new Error('Önbellek anahtarı eksik.');
    const onbellek = new SifreliOnbellek(depo, anahtar);
    const uygula = (yuk: MacYuk) => istemci.durum.guncelle((a) => macYukUygula(a, yuk, SIMDI)?.anlik ?? a);
    try {
      await istemci.baslat();
      uygula(liste);
      const durdurId = await istemci.isDurdur('g1', '  Dur ve bekle  ');
      const bosId = await istemci.isDurdur('g1', '  ');
      const yanitId = await istemci.masaYanitla('g1', '  Devam  ');
      await istemci.giden.bosalt();
      const yukler = await Promise.all(role.istekler.map(async (i) => TelYukSemasi.parse((await zarfAc(JSON.parse(i.govde), {
        aliciXGizli: mac.x.gizli, aliciXAcik: mac.x.acik, gonderenEdAcik: tel.e.acik, simdi: zaman.simdi,
      })).yuk)));
      const [durdur, bos, yanit] = yukler;
      expect(durdur).toEqual({ tur: 'is.durdur', islemId: durdurId, gorevId: 'g1', metin: 'Dur ve bekle' });
      expect(bos).toEqual({ tur: 'is.durdur', islemId: bosId, gorevId: 'g1' });
      expect(yukler).toHaveLength(3);
      expect(yanit).toEqual({ tur: 'is.yanitla', islemId: yanitId, gorevId: 'g1', metin: 'Devam', gordu: 2 });
      expect(istemci.anlik().islemler[yanitId]).toMatchObject({ tur: 'is.yanitla', durum: 'rolede' });
      const kalici = await kaliciDurumYukle(onbellek);
      expect(kalici.masa?.yanitlar['g1']).toEqual([{ islemId: yanitId, metin: 'Devam', zaman: SIMDI }]);
      expect(kalici.islemler?.[yanitId]).toMatchObject({ tur: 'is.yanitla' });
    } finally {
      istemci.durdur();
    }
  });
});
