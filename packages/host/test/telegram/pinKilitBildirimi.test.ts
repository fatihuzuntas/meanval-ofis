// TY-4 PIN kilidi Mac bildirimi: 5 yanlış PIN'de 15 dk kilit olunca masaüstüne nötr (adsız, eylemsiz)
// bildirim gider; main yokken ya da kayıt modunda bekler, kilit süresince tikte iletilir; aynı kilit
// yeniden başlatmada yinelenmez. Gerçek kompozisyon (telegramTamYetkiKur) + gerçek MacKanali; ağ yok.
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { MacBildirimCercevesiSemasi } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { MacBaglantisi } from '../../src/bildirim/index.js';
import { MacKanali } from '../../src/bildirim/macKanali.js';
import { telegramTamYetkiKur } from '../../src/baslat/tamYetki.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { PIN_EN_COK_YANLIS, PIN_KILIT_MS } from '../../src/telegram/oturum.js';
import { pinOzetiUret } from '../../src/telegram/pin.js';
import { geciciDizin, testDb } from '../orkestrasyon/yardimci.js';

const OZET = pinOzetiUret('4820', n => Buffer.alloc(n));
const BASLANGIC = Date.parse('2026-11-23T08:00:00Z');

const dizinler: string[] = [];
afterEach(async () => {
  for (const d of dizinler.splice(0)) await rm(d, { recursive: true, force: true });
});

function baglanti(no = 1): MacBaglantisi & { cerceveler: { tur: string }[] } {
  const cerceveler: { tur: string }[] = [];
  return { baglantiNo: no, cerceveler, cerceveGonder: (c) => { cerceveler.push(c); return true; }, kapaninca: () => undefined };
}

function hostAc(yol: string, saat: { t: number }, kayit = false) {
  const db = testDb(yol);
  const mod = { acik: kayit };
  const mac = new MacKanali({ kayitModuAcik: () => mod.acik, adIzinli: () => true, saat: () => saat.t });
  const tg = telegramTamYetkiKur({
    db, mac, yazici: new OlayYazici(db), kayitModu: new KayitModu(), etkin: () => null,
    sirOku: (ad) => (ad === 'ofis.telegram.pin' ? OZET : null), log: () => undefined, saat: () => saat.t,
  });
  return { db, mac, mod, tg };
}

async function kilitle(h: ReturnType<typeof hostAc>): Promise<void> {
  for (let i = 0; i < PIN_EN_COK_YANLIS; i++) await h.tg.oturum.giris('1111');
}

function yukler(b: { cerceveler: { tur: string }[] }) {
  return b.cerceveler.filter(c => c.tur === 'bildirim.mac').map(c => MacBildirimCercevesiSemasi.parse(c).yuk);
}

async function dbYolu(): Promise<string> {
  const d = await geciciDizin();
  dizinler.push(d);
  return join(d, 'ofis.db');
}

describe('TY-4 PIN kilidi Mac bildirimi', () => {
  it('5. yanlışta kilitlenince hemen tek, nötr bildirim gider; yanlışlar öncesi bildirim yok', async () => {
    const saat = { t: BASLANGIC };
    const h = hostAc(await dbYolu(), saat);
    const b = baglanti();
    h.mac.abone(b);
    for (let i = 0; i < PIN_EN_COK_YANLIS - 1; i++) await h.tg.oturum.giris('1111');
    expect(yukler(b)).toEqual([]);
    expect(await h.tg.oturum.giris('1111')).toEqual({ tur: 'kilitli', kilitBitis: BASLANGIC + PIN_KILIT_MS });
    expect(yukler(b)).toEqual([{ outboxId: `pin-kilidi:${BASLANGIC + PIN_KILIT_MS}`, tur: 'pin_kilidi', eylemler: [] }]);
    // Kilitliyken gelen denemeler ve tikler yinelemez.
    await h.tg.oturum.giris('4820');
    expect(h.tg.pinKilidi.denetle()).toBe('iletildi');
    expect(yukler(b)).toHaveLength(1);
    // Yük kurum/kişi adı taşımaz.
    expect(JSON.stringify(b.cerceveler)).not.toMatch(/meanval|kullanici/i);
    h.db.kapat();
  });

  it('kayıt modunda itilmez; mod kapanınca kilit süresince tikte iletilir, kilit bitince gitmez', async () => {
    const saat = { t: BASLANGIC };
    const h = hostAc(await dbYolu(), saat, true);
    const b = baglanti();
    h.mac.abone(b);
    await kilitle(h);
    expect(h.tg.pinKilidi.denetle()).toBe('bekliyor');
    expect(yukler(b)).toEqual([]);
    h.mod.acik = false;
    saat.t += 60_000;
    expect(h.tg.pinKilidi.denetle()).toBe('iletildi');
    expect(yukler(b).map(y => y.tur)).toEqual(['pin_kilidi']);
    expect(yukler(b)[0]?.ad).toBeUndefined();

    // İkinci kilit main bağlı değilken: süre dolunca bildirim düşer.
    const h2 = hostAc(await dbYolu(), saat);
    await kilitle(h2);
    expect(h2.tg.pinKilidi.denetle()).toBe('bekliyor');
    saat.t += PIN_KILIT_MS;
    const b2 = baglanti();
    h2.mac.abone(b2);
    expect(h2.tg.pinKilidi.denetle()).toBeNull();
    expect(yukler(b2)).toEqual([]);
    h.db.kapat();
    h2.db.kapat();
  });

  it('main yokken kurulan kilit yeniden başlatmadan sonra bir kez iletilir, sonra yinelenmez', async () => {
    const yol = await dbYolu();
    const saat = { t: BASLANGIC };
    const h1 = hostAc(yol, saat);
    await kilitle(h1);
    expect(h1.tg.pinKilidi.denetle()).toBe('bekliyor');
    h1.db.kapat();

    const h2 = hostAc(yol, saat);
    const b = baglanti();
    h2.mac.abone(b);
    saat.t += 30_000;
    expect(h2.tg.pinKilidi.denetle()).toBe('iletildi');
    h2.db.kapat();

    const h3 = hostAc(yol, saat);
    const b3 = baglanti();
    h3.mac.abone(b3);
    expect(h3.tg.pinKilidi.denetle()).toBe('iletildi');
    expect(yukler(b)).toHaveLength(1);
    expect(yukler(b3)).toEqual([]);
    h3.db.kapat();
  });
});
