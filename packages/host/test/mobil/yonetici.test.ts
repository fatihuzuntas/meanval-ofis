// Host mobil yönetici bağlantısı (iş 5): bayrak, liste/kayıt modu, esitle, içeriksiz push,
// karar yolları/ret kodları, çevrimdışı kuyruk, bekleyen.pub (0600) ve yetkisiz cihaz reddi.
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  b64e, ed25519Imzala, kimlikUret, ucAnahtariUret, utf8, YoneticiListeYukuSemasi, yoneticiOnayMetni, type YoneticiListeYuku,
} from '@ofis/mobil-protokol';
import { KURTARILABILIR } from '../../src/mobil/gelen.js';
import {
  bekleyenAnahtarYolu, MobilYonetici, YONETICI_CEP_GONDER, YONETICI_SONUC_PENCERE_MS,
} from '../../src/mobil/yonetici.js';
import { YONETICI_ONAY_OMRU_MS, YoneticiIstekleri } from '../../src/yonetici/istekler.js';
import type { YardimciDurumu } from '../../src/yonetici/yardimci.js';
import { akit, kopruTestKur, pushAboneligiYaz, pushCoz, SahteTelefon, type TestKurulumu } from './sahteRole.js';

const MAKINE_ID = 'makine_1234567890abcdef';
const PARMAK_IZI = '0123 4567 89ab cdef 0123 4567 89ab cdef';
const SAHTE_IMZA = b64e(new Uint8Array(64).fill(7));

const temizlik: (() => void)[] = [];
afterEach(() => {
  for (const fn of temizlik.splice(0)) fn();
  YONETICI_CEP_GONDER.acik = false;
});

function geciciVeri(): string {
  const d = mkdtempSync(join(tmpdir(), 'ofis-mobil-yonetici-'));
  temizlik.push(() => rmSync(d, { recursive: true, force: true }));
  return d;
}

function kur(sec: {
  durumFn?: () => Promise<YardimciDurumu>;
  pushOnay?: boolean;
  anahtarBildir?: (mesaj: string, yol: string) => void;
} = {}) {
  const veri = geciciVeri();
  let saatFn = (): number => 1_000_000;
  const kayitModu = { acik: false };
  const istekler = new YoneticiIstekleri({ saat: () => saatFn(), kayitModu, zamanlayiciAcik: false });
  const durum = vi.fn(sec.durumFn ?? (async (): Promise<YardimciDurumu> => ({
    kurulu: true, iptal: false, parmakIzi: PARMAK_IZI, makineId: MAKINE_ID,
  })));
  const acikAnahtarAyarla = vi.fn<(a: Uint8Array | undefined) => void>();
  const yardimci = { durum, acikAnahtarAyarla, onbellekMakineId: undefined as string | undefined };
  const k: TestKurulumu = kopruTestKur({
    yaml: sec.pushOnay === false ? { mobil: { etkin: true, roleUrl: 'https://role.ornek.test', push: { onay: false } } } : {},
    ek: {
      yollar: { gelistirme: false, veri },
      yonetici: { istekler, yardimci, ...(sec.anahtarBildir === undefined ? {} : { anahtarBildir: sec.anahtarBildir }) },
    },
  });
  saatFn = k.zaman.saat;
  Object.defineProperty(kayitModu, 'acik', { get: () => k.mod.acik });
  temizlik.push(() => { istekler.kapat(); k.kopru.baglanti.kapat(); k.db.kapat(); });
  const listeler = async (tel: SahteTelefon, macEd: string): Promise<YoneticiListeYuku[]> =>
    (await k.yukler(tel, macEd)).filter((y): y is YoneticiListeYuku => y.tur === 'yonetici.liste');
  return { k, veri, istekler, yardimci, listeler };
}

describe('bayrak kapalı', () => {
  it('kapalıyken liste/push yok, karar ve anahtar desteklenmiyor döner', async () => {
    YONETICI_CEP_GONDER.acik = false;
    const { k, istekler, yardimci, listeler } = kur();
    const { tel, macX, macEd } = await k.hazirla();
    await pushAboneligiYaz(k.db, tel.id);
    await k.baglan();

    const r = istekler.ekle({ komut: 'id -u', cwd: '/tmp', isteyen: 'test', dogrulanmis: false });
    await k.kopru.bekle();
    await akit(5);
    expect(await listeler(tel, macEd)).toEqual([]);
    expect(yardimci.durum).not.toHaveBeenCalled();
    expect(k.role.cerceveler.filter((c) => c.t === 'push.simdi')).toEqual([]);

    await k.isle(tel, macX, macEd, { tur: 'esitle.iste', islemId: kimlikUret(), neler: ['onay'] });
    expect(await listeler(tel, macEd)).toEqual([]);

    expect(await k.isle(tel, macX, macEd, { tur: 'yonetici.karar', islemId: kimlikUret(), istekId: r.istekId, karar: 'reddet' }))
      .toMatchObject({ durum: 'ret', kod: 'desteklenmiyor' });
    const anahtar = await ucAnahtariUret('Ed25519');
    expect(await k.isle(tel, macX, macEd, { tur: 'yonetici.anahtar', islemId: kimlikUret(), acik: anahtar.acik }))
      .toMatchObject({ durum: 'ret', kod: 'desteklenmiyor' });
  });

  it('gönderim anında bayrak kapanırsa bekleyen yonetici.liste iptal olur', async () => {
    YONETICI_CEP_GONDER.acik = true;
    let coz: ((d: YardimciDurumu) => void) | undefined;
    const { k, listeler } = kur({ durumFn: () => new Promise<YardimciDurumu>((r) => { coz = r; }) });
    const { tel, macEd } = await k.hazirla();
    const baglanSozu = k.baglan();
    const son = Date.now() + 5000;
    while (coz === undefined && Date.now() < son) await akit(2);
    expect(coz).toBeTypeOf('function');
    YONETICI_CEP_GONDER.acik = false;
    coz!({ kurulu: true, iptal: false, parmakIzi: PARMAK_IZI, makineId: MAKINE_ID });
    await baglanSozu;
    expect(await listeler(tel, macEd)).toEqual([]);
  });
});

describe('liste içeriği, esitle ve kayıt modu', () => {
  it('kurulum durumları, 10 dk penceresi, en çok 10 sınırı ve esitle.iste', async () => {
    YONETICI_CEP_GONDER.acik = true;
    let durumDegeri: YardimciDurumu | 'hata' = { kurulu: true, iptal: false, parmakIzi: PARMAK_IZI, makineId: MAKINE_ID };
    const { k, istekler, listeler } = kur({
      durumFn: async () => {
        if (durumDegeri === 'hata') throw new Error('sudo yok');
        return durumDegeri;
      },
    });
    const { tel, macX, macEd } = await k.hazirla();
    await k.baglan();
    expect(await listeler(tel, macEd)).toHaveLength(1);

    // 11 adet sonuçlanan + 1 bekleyen: en çok 10 gider ve bekleyen korunur.
    for (let i = 0; i < 11; i++) {
      const r = istekler.ekle({ komut: `echo is-${i}`, cwd: '/tmp', isteyen: 'proje a terminali', dogrulanmis: true });
      istekler.karar(r.istekId, 'reddet');
      k.zaman.simdi += 1000;
    }
    const bekleyen = istekler.ekle({ komut: 'id -u', cwd: '/tmp', isteyen: 'bağımsız', dogrulanmis: false });
    await k.kopru.bekle();
    await akit(5);

    const son = (await listeler(tel, macEd)).at(-1)!;
    expect(YoneticiListeYukuSemasi.safeParse(son).success).toBe(true);
    expect(son.kurulum).toEqual({ durum: 'kurulu', parmakIzi: PARMAK_IZI });
    expect(son.istekler).toHaveLength(10);
    expect(son.istekler.some((x) => x.istekId === bekleyen.istekId && x.makineId === MAKINE_ID)).toBe(true);
    expect(son.istekler.some((x) => x.komut === 'echo is-0')).toBe(false);

    // 7 dk sonra (5 dk depo ömründen sonra, 10 dk penceresinde) son sonuç hâlâ listede.
    k.zaman.simdi += 7 * 60_000;
    const once = (await listeler(tel, macEd)).length;
    await k.isle(tel, macX, macEd, { tur: 'esitle.iste', islemId: kimlikUret(), neler: ['onay'] });
    const esitleSon = (await listeler(tel, macEd)).at(-1)!;
    expect((await listeler(tel, macEd)).length).toBeGreaterThan(once);
    expect(esitleSon.istekler.some((x) => x.komut === 'echo is-10')).toBe(true);

    // 10 dk geçince eski sonuçlar düşer.
    k.zaman.simdi += YONETICI_SONUC_PENCERE_MS + 1000;
    await k.isle(tel, macX, macEd, { tur: 'esitle.iste', islemId: kimlikUret(), neler: ['onay'] });
    expect((await listeler(tel, macEd)).at(-1)?.istekler).toEqual([]);

    // iptal ve hata -> kurulu_degil
    durumDegeri = { kurulu: true, iptal: true, parmakIzi: PARMAK_IZI, makineId: MAKINE_ID };
    await k.isle(tel, macX, macEd, { tur: 'esitle.iste', islemId: kimlikUret(), neler: ['onay'] });
    expect((await listeler(tel, macEd)).at(-1)?.kurulum).toEqual({ durum: 'iptal', parmakIzi: PARMAK_IZI });

    durumDegeri = 'hata';
    await k.isle(tel, macX, macEd, { tur: 'esitle.iste', islemId: kimlikUret(), neler: ['onay'] });
    expect((await listeler(tel, macEd)).at(-1)?.kurulum).toEqual({ durum: 'kurulu_degil' });
  });

  it('kayıt modunda istekler boş gider, komut/cwd/çıktı sızmaz', async () => {
    YONETICI_CEP_GONDER.acik = true;
    const { k, istekler, listeler } = kur();
    const { tel, macX, macEd } = await k.hazirla();
    await k.baglan();
    istekler.ekle({ komut: 'echo GIZLI-KOMUT-42', cwd: '/tmp/gizli-dizin', isteyen: 'proje gizli', dogrulanmis: true });
    await k.kopru.bekle();

    k.mod.ayarla(true);
    await k.isle(tel, macX, macEd, { tur: 'esitle.iste', islemId: kimlikUret(), neler: ['onay'] });
    const son = (await listeler(tel, macEd)).at(-1)!;
    expect(son.kurulum.durum).toBe('kurulu');
    expect(son.istekler).toEqual([]);
    expect(JSON.stringify(son)).not.toContain('GIZLI-KOMUT-42');
    expect(JSON.stringify(son)).not.toContain('gizli-dizin');
  });
});

describe('içeriksiz push', () => {
  it('yeni bekleyen istekte bir kez nötr push gönderir; komut/cwd/isteyen sızmaz', async () => {
    YONETICI_CEP_GONDER.acik = true;
    const { k, istekler } = kur();
    const { tel } = await k.hazirla();
    const abone = await pushAboneligiYaz(k.db, tel.id);
    await k.baglan();

    const once = k.role.cerceveler.length;
    const r = istekler.ekle({
      komut: 'cat /etc/GIZLI-SIR-99', cwd: '/Users/ornek/gizli', isteyen: 'proje sirli terminali', dogrulanmis: true,
    });
    await k.kopru.bekle();
    await akit(10);

    const pushCerceveleri = k.role.cerceveler.slice(once).filter((c) => c.t === 'push.simdi');
    expect(pushCerceveleri).toHaveLength(1);
    const cozulen = await pushCoz(abone, pushCerceveleri[0]!.oge.govde);
    expect(cozulen).toMatchObject({ tur: 'onay', baslik: 'Yönetici komutu onay bekliyor', govde: '' });
    expect(JSON.stringify(cozulen)).not.toContain('GIZLI-SIR-99');
    expect(JSON.stringify(cozulen)).not.toContain('sirli');

    // Aynı istek için liste yeniden gidince ikinci push yok.
    istekler.ekle({ komut: 'id -u', cwd: '/tmp', isteyen: 'x', dogrulanmis: false });
    await k.kopru.bekle();
    await akit(10);
    expect(k.role.cerceveler.slice(once).filter((c) => c.t === 'push.simdi')).toHaveLength(2);
    expect(r.istekId).toHaveLength(22);
  });

  it('push anahtarı yonetici|<istekId>, kayıt modu ve izin kapalıyken push gitmez', async () => {
    YONETICI_CEP_GONDER.acik = true;
    const kayitModu = { acik: false, rev: 0 };
    let izin = true;
    const pushlar: { anahtar: string; baslik: string; govde: string; gonderilebilir: boolean }[] = [];
    const istekler = new YoneticiIstekleri({ kayitModu, zamanlayiciAcik: false });
    const y = new MobilYonetici({
      istekler,
      yardimci: { durum: async () => ({ kurulu: true, iptal: false, makineId: MAKINE_ID }), acikAnahtarAyarla: vi.fn() },
      kayitModu, rev: () => 1, saat: () => 10_000, yuk: async () => 'ok',
      cihaz: () => ({ id: 'c1', edPub: 'e', xPub: 'x', durum: 'etkin', eslendi: 1, iptal: null, push: null }),
      bagli: () => true, pushIzni: () => izin,
      push: async (d, g) => { pushlar.push({ anahtar: d.anahtar, baslik: d.baslik, govde: d.govde, gonderilebilir: g() }); return true; },
      log: () => undefined,
    });
    temizlik.push(() => { y.kapat(); istekler.kapat(); });

    const r1 = istekler.ekle({ komut: 'echo GIZLI', cwd: '/tmp', isteyen: 'a', dogrulanmis: false });
    expect(pushlar).toEqual([{ anahtar: `yonetici|${r1.istekId}`, baslik: 'Yönetici komutu onay bekliyor', govde: '', gonderilebilir: true }]);

    izin = false;
    istekler.ekle({ komut: 'echo 2', cwd: '/tmp', isteyen: 'a', dogrulanmis: false });
    expect(pushlar).toHaveLength(1);

    izin = true;
    kayitModu.acik = true;
    await y.gonder(true);
    expect(pushlar).toHaveLength(1);
  });
});

describe('yonetici.karar yolları, ret kodları ve çevrimdışı kuyruk', () => {
  it('PIN oturumu gerekmeden reddet/onayla kabul eder; sonuç sonra yonetici.liste ile gelir', async () => {
    YONETICI_CEP_GONDER.acik = true;
    const { k, istekler, listeler } = kur();
    const { tel, macX, macEd } = await k.hazirla();
    await k.baglan();

    const r1 = istekler.ekle({ komut: 'id -u', cwd: '/tmp', isteyen: 't', dogrulanmis: false });
    expect(await k.isle(tel, macX, macEd, { tur: 'yonetici.karar', islemId: kimlikUret(), istekId: r1.istekId, karar: 'reddet' }))
      .toMatchObject({ durum: 'tamam' });
    expect(istekler.getir(r1.istekId)?.durum).toBe('reddedildi');
    expect(await k.isle(tel, macX, macEd, { tur: 'yonetici.karar', islemId: kimlikUret(), istekId: r1.istekId, karar: 'reddet' }))
      .toMatchObject({ durum: 'ret', kod: 'kart_kapali' });
    expect(await k.isle(tel, macX, macEd, { tur: 'yonetici.karar', islemId: kimlikUret(), istekId: kimlikUret(), karar: 'reddet' }))
      .toMatchObject({ durum: 'ret', kod: 'kart_kapali' });

    // Onayla (imzalı) -> hemen tamam, sonra sonucYaz -> yonetici.liste içinde sonuç
    const r2 = istekler.ekle({ komut: 'whoami', cwd: '/tmp', isteyen: 't', dogrulanmis: true });
    const anahtar = await ucAnahtariUret('Ed25519');
    const metin = await yoneticiOnayMetni({
      makineId: MAKINE_ID, istekId: r2.istekId, nonce: r2.nonce, bitisMs: r2.bitisMs, sureSn: r2.sureSn, cwd: r2.cwd, komut: r2.komut,
    });
    const imza = b64e(await ed25519Imzala(anahtar.gizli, utf8(metin)));
    const bekleSozu = istekler.kararBekle(r2.istekId);

    expect(await k.isle(tel, macX, macEd, {
      tur: 'yonetici.karar', islemId: kimlikUret(), istekId: r2.istekId, karar: 'onayla', imza,
    })).toMatchObject({ durum: 'tamam' });
    expect(await bekleSozu).toEqual({ tur: 'onayla', imza });
    expect(istekler.getir(r2.istekId)?.durum).toBe('calisiyor');

    istekler.sonucYaz(r2.istekId, { durum: 'tamam', cikisKodu: 0, cikti: 'root\n' });
    await k.kopru.bekle();
    await akit(5);
    const son = (await listeler(tel, macEd)).at(-1)!;
    expect(son.istekler.find((x) => x.istekId === r2.istekId)?.sonuc).toEqual({
      durum: 'tamam', cikisKodu: 0, sonSatirlar: ['root'],
    });
  });

  it('süresi dolmuş -> suresi_doldu; kayıt modu -> kayit_modu', async () => {
    YONETICI_CEP_GONDER.acik = true;
    const { k, istekler } = kur();
    const { tel, macX, macEd } = await k.hazirla();
    await k.baglan();

    const r1 = istekler.ekle({ komut: 'id -u', cwd: '/tmp', isteyen: 't', dogrulanmis: false });
    k.zaman.simdi += YONETICI_ONAY_OMRU_MS + 1;
    expect(await k.isle(tel, macX, macEd, { tur: 'yonetici.karar', islemId: kimlikUret(), istekId: r1.istekId, karar: 'onayla', imza: SAHTE_IMZA }))
      .toMatchObject({ durum: 'ret', kod: 'suresi_doldu' });
    const r2 = istekler.ekle({ komut: 'id -u', cwd: '/tmp', isteyen: 't', dogrulanmis: false });
    k.mod.ayarla(true);
    expect(await k.isle(tel, macX, macEd, { tur: 'yonetici.karar', islemId: kimlikUret(), istekId: r2.istekId, karar: 'reddet' }))
      .toMatchObject({ durum: 'ret', kod: 'kayit_modu' });
  });

  it('çevrimdışı kuyruktan gelen karar cevrimdisi_onay_yok döner ve KURTARILABILIR dışındadır', async () => {
    expect(KURTARILABILIR.has('yonetici.karar')).toBe(false);
    expect(KURTARILABILIR.has('yonetici.anahtar')).toBe(false);
    YONETICI_CEP_GONDER.acik = true;
    const { k, istekler } = kur();
    const { tel, macX, macEd } = await k.hazirla();
    await k.baglan();
    const sayi = k.role.baglantiSayisi;
    k.role.kapat(1006);
    await akit(5);

    const r = istekler.ekle({ komut: 'id -u', cwd: '/tmp', isteyen: 't', dogrulanmis: false });
    const islemId = kimlikUret();
    // Bağlantı kapalıyken röle kuyruğuna bırakılır (uyanış partisi -> cevrimdisi: true).
    k.role.tmEkle(await tel.zarf({
      tur: 'yonetici.karar', islemId, istekId: r.istekId, karar: 'onayla', imza: SAHTE_IMZA,
    }, macX, k.zaman.simdi), false);
    await k.zaman.ilerle(1000);
    const son = Date.now() + 5000;
    while ((k.role.baglantiSayisi === sayi || k.kopru.baglanti.durum !== 'canli') && Date.now() < son) await akit(2);
    await k.kopru.bekle();
    await akit(5);
    const sonuc = (await k.yukler(tel, macEd)).find((y) => y.tur === 'islem.sonuc' && y.islemId === islemId);
    expect(sonuc).toMatchObject({ durum: 'ret', kod: 'cevrimdisi_onay_yok' });
    expect(istekler.getir(r.istekId)?.durum).toBe('bekliyor');
  });
});

describe('yonetici.anahtar ve yetkisiz cihaz reddi', () => {
  it('bekleyen.pub dosyasını 0600 (43 karakter b64url + LF) yazar, acikAnahtarAyarla ve bildirim çağırır', async () => {
    YONETICI_CEP_GONDER.acik = true;
    const bildir = vi.fn();
    const { k, veri, yardimci } = kur({ anahtarBildir: bildir });
    const { tel, macX, macEd } = await k.hazirla();
    await k.baglan();

    const anahtar = await ucAnahtariUret('Ed25519');
    expect(await k.isle(tel, macX, macEd, {
      tur: 'yonetici.anahtar', islemId: kimlikUret(), acik: anahtar.acik,
    })).toMatchObject({ durum: 'tamam' });

    const yol = bekleyenAnahtarYolu(veri);
    expect(yol).toBe(join(veri, 'yonetici', 'bekleyen.pub'));
    expect(statSync(join(veri, 'yonetici')).mode & 0o777).toBe(0o700);
    expect(statSync(yol).mode & 0o777).toBe(0o600);
    const icerik = readFileSync(yol, 'utf8');
    expect(icerik).toBe(`${anahtar.acik}\n`);
    expect(icerik.length).toBe(44);
    expect(yardimci.acikAnahtarAyarla).toHaveBeenCalledTimes(1);
    expect(b64e(yardimci.acikAnahtarAyarla.mock.calls[0]?.[0] ?? new Uint8Array())).toBe(anahtar.acik);
    const beklenenMesaj = `Telefondan yönetici anahtarı geldi; kurulum için: sudo …/meanval-kok kur ${yol}`;
    expect(bildir).toHaveBeenCalledWith(beklenenMesaj, yol);
    expect(k.log).toHaveBeenCalledWith(beklenenMesaj);

    // Kayıt modunda reddedilir.
    k.mod.ayarla(true);
    const baska = await ucAnahtariUret('Ed25519');
    expect(await k.isle(tel, macX, macEd, {
      tur: 'yonetici.anahtar', islemId: kimlikUret(), acik: baska.acik,
    })).toMatchObject({ durum: 'ret', kod: 'kayit_modu' });
    expect(readFileSync(yol, 'utf8')).toBe(`${anahtar.acik}\n`);
  });

  it('yetkisiz veya iptal edilmiş cihaz karar ve anahtar işleyemez', async () => {
    YONETICI_CEP_GONDER.acik = true;
    const { k, veri, istekler, yardimci } = kur();
    const { tel, macX } = await k.hazirla();
    const yabanci = await SahteTelefon.kur();
    await k.baglan();

    const r = istekler.ekle({ komut: 'id -u', cwd: '/tmp', isteyen: 't', dogrulanmis: false });
    const anahtar = await ucAnahtariUret('Ed25519');
    // Eşlenmemiş cihaz zarfı GelenIsleyici tarafından reddedilir.
    k.role.tmEkle(await yabanci.zarf({
      tur: 'yonetici.karar', islemId: kimlikUret(), istekId: r.istekId, karar: 'reddet',
    }, macX, k.zaman.simdi));
    k.role.tmEkle(await yabanci.zarf({
      tur: 'yonetici.anahtar', islemId: kimlikUret(), acik: anahtar.acik,
    }, macX, k.zaman.simdi));
    await k.kopru.bekle();
    await akit(10);
    expect(istekler.getir(r.istekId)?.durum).toBe('bekliyor');
    expect(yardimci.acikAnahtarAyarla).not.toHaveBeenCalled();

    // Doğrudan çağrıda da iptal edilmiş/yanlış cihaz `cihaz_iptal` döner.
    const dogrudan = new MobilYonetici({
      istekler, yardimci, kayitModu: { acik: false, rev: 0 }, rev: () => 1, saat: k.zaman.saat,
      yuk: async () => null,
      cihaz: () => ({ id: tel.id, edPub: tel.ed.acik, xPub: tel.x.acik, durum: 'iptal', eslendi: 1, iptal: 2, push: null }),
      bagli: () => true, pushIzni: () => true, push: async () => true, veriDizini: veri, log: () => undefined,
    });
    temizlik.push(() => dogrudan.kapat());
    expect(dogrudan.karar(
      { tur: 'yonetici.karar', islemId: kimlikUret(), istekId: r.istekId, karar: 'reddet' },
      { cihazId: tel.id, zaman: k.zaman.simdi, cevrimdisi: false },
    )).toEqual({ durum: 'ret', kod: 'cihaz_iptal' });
    expect(await dogrudan.anahtar(
      { tur: 'yonetici.anahtar', islemId: kimlikUret(), acik: anahtar.acik },
      { cihazId: tel.id, zaman: k.zaman.simdi, cevrimdisi: false },
    )).toEqual({ durum: 'ret', kod: 'cihaz_iptal' });
  });
});
