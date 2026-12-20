import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dbAc, type Db } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import {
  OTURUM_BOSTA_MS, OTURUM_EN_COK_MS, PIN_EN_COK_YANLIS, PIN_KILIT_MS,
  TelegramOturumu, type TelegramOturumuSecenekleri,
} from '../../src/telegram/oturum.js';
import { pinOzetiUret } from '../../src/telegram/pin.js';

const PIN = '4820';
const YANLIS_PIN = '4821';
const OZET = pinOzetiUret(PIN, n => Buffer.alloc(n));
const BASLANGIC = Date.parse('2026-11-23T08:00:00Z');

let db: Db;
let simdi: number;

beforeEach(() => {
  db = dbAc(':memory:');
  migrationUygula(db);
  simdi = BASLANGIC;
});
afterEach(() => db.kapat());

function kur(pinOzetiOku: TelegramOturumuSecenekleri['pinOzetiOku'] = () => OZET): TelegramOturumu {
  return new TelegramOturumu({ db, pinOzetiOku, saat: () => simdi });
}

it('doğru PIN ile oturumu açar ve çıkışta kapatır', async () => {
  const oturum = kur(async () => ` ${OZET}\n`);
  expect(oturum.durum()).toEqual({ durum: 'kapali', bitis: null });
  expect(await oturum.giris(PIN)).toEqual({ tur: 'acildi', bitis: simdi + OTURUM_EN_COK_MS });
  expect(oturum.durum()).toEqual({ durum: 'acik', bitis: simdi + OTURUM_BOSTA_MS });
  expect(oturum.acikMi()).toBe(true);
  oturum.cikis();
  expect(oturum.acikMi()).toBe(false);
});

it('dört yanlış denemeden sonra doğru PIN sayacı sıfırlar', async () => {
  const oturum = kur();
  for (const kalan of [4, 3, 2, 1]) expect(await oturum.giris(YANLIS_PIN)).toEqual({ tur: 'yanlis', kalan });
  expect(await oturum.giris(PIN)).toMatchObject({ tur: 'acildi' });
  expect(await oturum.giris(YANLIS_PIN)).toEqual({ tur: 'yanlis', kalan: 4 });
  oturum.cikis();
  expect(await oturum.giris(YANLIS_PIN)).toEqual({ tur: 'yanlis', kalan: 3 });
});

it('beşinci yanlış giriş açık oturumu kapatır ve 15 dakika boyunca doğru PIN’i reddeder', async () => {
  const oku = vi.fn(() => OZET);
  const oturum = kur(oku);
  await oturum.giris(PIN);
  for (let i = 0; i < PIN_EN_COK_YANLIS - 1; i++) await oturum.giris(YANLIS_PIN);
  const kilitBitis = simdi + PIN_KILIT_MS;
  expect(await oturum.giris(YANLIS_PIN)).toEqual({ tur: 'kilitli', kilitBitis });
  expect(oturum.acikMi()).toBe(false);
  expect(oturum.durum()).toEqual({ durum: 'kilitli', bitis: kilitBitis });
  oku.mockClear();
  simdi = kilitBitis - 1;
  expect(await oturum.giris(PIN)).toEqual({ tur: 'kilitli', kilitBitis });
  expect(oku).not.toHaveBeenCalled();
  simdi = kilitBitis;
  expect(oturum.durum()).toEqual({ durum: 'kapali', bitis: null });
  expect(await oturum.giris(YANLIS_PIN)).toEqual({ tur: 'yanlis', kalan: 4 });
  expect(await oturum.giris(PIN)).toMatchObject({ tur: 'acildi' });
});

it('yeni örnek sayacı ve kilidi veritabanından devralır', async () => {
  const ilk = kur();
  for (let i = 0; i < PIN_EN_COK_YANLIS - 2; i++) await ilk.giris(YANLIS_PIN);
  const yeni = kur();
  expect(await yeni.giris(YANLIS_PIN)).toEqual({ tur: 'yanlis', kalan: 1 });
  const kilitBitis = simdi + PIN_KILIT_MS;
  expect(await yeni.giris(YANLIS_PIN)).toEqual({ tur: 'kilitli', kilitBitis });
  expect(kur().durum()).toEqual({ durum: 'kilitli', bitis: kilitBitis });
});

it('yeni örnek açık oturumu devralmaz', async () => {
  expect(await kur().giris(PIN)).toMatchObject({ tur: 'acildi' });
  expect(kur().durum()).toEqual({ durum: 'kapali', bitis: null });
});

it('durum ve dokunmadan denetim boşta kalma süresini yenilemez', async () => {
  const oturum = kur();
  await oturum.giris(PIN);
  const bitis = BASLANGIC + OTURUM_BOSTA_MS;
  simdi = bitis - 1;
  expect(oturum.acikMi(false)).toBe(true);
  expect(oturum.durum()).toEqual({ durum: 'acik', bitis });
  simdi = bitis;
  expect(oturum.acikMi()).toBe(false);
  expect(oturum.durum()).toEqual({ durum: 'kapali', bitis: null });
});

it('etkin kullanım oturumu uzatır, 24 saat dolunca oturum kapanır', async () => {
  const oturum = kur();
  await oturum.giris(PIN);
  simdi += OTURUM_BOSTA_MS - 1;
  expect(oturum.acikMi()).toBe(true);
  expect(oturum.durum()).toEqual({ durum: 'acik', bitis: simdi + OTURUM_BOSTA_MS });
  simdi += OTURUM_BOSTA_MS - 1;
  expect(oturum.acikMi()).toBe(true);
  const son = BASLANGIC + OTURUM_EN_COK_MS;
  expect(oturum.durum()).toEqual({ durum: 'acik', bitis: son });
  simdi = son;
  expect(oturum.acikMi()).toBe(false);
});

it('özet bulunamazsa veya biçimi bozuksa deneme sayılmaz', async () => {
  let ozet: string | null = null;
  const oturum = kur(() => ozet);
  expect(await oturum.giris(PIN)).toEqual({ tur: 'pin_yok' });
  ozet = 'bozuk';
  expect(await oturum.giris(PIN)).toEqual({ tur: 'pin_yok' });
  ozet = OZET;
  expect(await oturum.giris(YANLIS_PIN)).toEqual({ tur: 'yanlis', kalan: 4 });
});

it('eşzamanlı altı yanlış girişin yalnız ilk beşi PIN özetini okur', async () => {
  const oku = vi.fn(async () => OZET);
  const oturum = kur(oku);
  const kilit = { tur: 'kilitli', kilitBitis: simdi + PIN_KILIT_MS };
  const sonuclar = await Promise.all(Array.from({ length: 6 }, () => oturum.giris(YANLIS_PIN)));
  const yanlislar = [4, 3, 2, 1].map(kalan => ({ tur: 'yanlis', kalan }));
  expect(sonuclar).toEqual([...yanlislar, kilit, kilit]);
  expect(oku).toHaveBeenCalledTimes(PIN_EN_COK_YANLIS);
});

it('sıfırlama açık oturumu, yanlış sayacını ve kalıcı kilidi temizler', async () => {
  const oturum = kur();
  await oturum.giris(PIN);
  await oturum.giris(YANLIS_PIN);
  oturum.sifirla();
  expect(oturum.acikMi()).toBe(false);
  expect(await oturum.giris(YANLIS_PIN)).toEqual({ tur: 'yanlis', kalan: 4 });
  for (let i = 1; i < PIN_EN_COK_YANLIS; i++) await oturum.giris(YANLIS_PIN);
  expect(oturum.durum().durum).toBe('kilitli');
  oturum.sifirla();
  expect(kur().durum()).toEqual({ durum: 'kapali', bitis: null });
  expect(await oturum.giris(PIN)).toMatchObject({ tur: 'acildi' });
});

it('PIN değişirken bekleyen özet eski oturumu açamaz', async () => {
  const okundu = Promise.withResolvers<void>();
  const ozet = Promise.withResolvers<string>();
  const oturum = kur(() => {
    okundu.resolve();
    return ozet.promise;
  });
  const giris = oturum.giris(PIN);
  await okundu.promise;
  oturum.sifirla();
  ozet.resolve(OZET);
  await expect(giris).resolves.toEqual({ tur: 'pin_yok' });
  expect(oturum.acikMi()).toBe(false);
});
