import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  BAGLANTI_HATA_KODLARI, BAGLANTI_METOTLARI, BAGLANTI_SEMALARI, BaglantiCoolifyYazParamsSemasi,
  BaglantiDurumSonucuSemasi, BaglantiEslemeBaslatSonucuSemasi, BaglantiPinAyarlaParamsSemasi,
  BaglantiSirSilParamsSemasi, BaglantiTelegramBotYazParamsSemasi, BOT_TOKEN_DESENI, COOLIFY_TOKEN_DESENI,
  OfisYamlSemasi, TELEGRAM_PIN_DESENI,
} from '../src/index.js';

const BOT = '123456789:AAbbCCddEEffGGhhIIjjKKllMMnnOOppQQ';
const COOLIFY = '12|abcdefABCDEF0123456789';
const ID = '11111111-1111-4111-8111-111111111111';
const KOTU_EKLER = [' ', '"', "'", '\\', '\n', '\r', '\t', ';', '$(id)', '`', '\u0000'];

describe('bağlantı sözleşmesi desenleri', () => {
  it('bot token deseni yalnız BotFather biçimini kabul eder', () => {
    expect(BOT_TOKEN_DESENI.test(BOT)).toBe(true);
    for (const ek of KOTU_EKLER) {
      expect(BOT_TOKEN_DESENI.test(BOT + ek)).toBe(false);
      expect(BOT_TOKEN_DESENI.test(ek + BOT)).toBe(false);
    }
    expect(BOT_TOKEN_DESENI.test(`-${BOT}`)).toBe(false);
    expect(BOT_TOKEN_DESENI.test('123:kisa')).toBe(false);
  });

  it('Coolify token deseni boşluk, tırnak, ters bölü, satır sonu ve - başlangıcını reddeder', () => {
    expect(COOLIFY_TOKEN_DESENI.test(COOLIFY)).toBe(true);
    for (const ek of KOTU_EKLER) expect(COOLIFY_TOKEN_DESENI.test(COOLIFY + ek)).toBe(false);
    expect(COOLIFY_TOKEN_DESENI.test(`-${COOLIFY}`)).toBe(false);
    expect(COOLIFY_TOKEN_DESENI.test('-w deger')).toBe(false);
    expect(COOLIFY_TOKEN_DESENI.test('kisa')).toBe(false);
    expect(COOLIFY_TOKEN_DESENI.test('a'.repeat(513))).toBe(false);
  });

  it('PIN 4-12 hane rakamdır', () => {
    expect(TELEGRAM_PIN_DESENI.test('1234')).toBe(true);
    expect(TELEGRAM_PIN_DESENI.test('123456789012')).toBe(true);
    for (const pin of ['123', '1234567890123', '12a4', '1234 ', ' 1234', '1234\n', '-123']) {
      expect(TELEGRAM_PIN_DESENI.test(pin)).toBe(false);
    }
  });
});

describe('bağlantı şemaları', () => {
  it('metot listesi ve şema eşlemesi birebir', () => {
    expect(Object.keys(BAGLANTI_SEMALARI).sort()).toEqual([...BAGLANTI_METOTLARI].sort());
    expect(BAGLANTI_HATA_KODLARI).toContain('kayit_modu');
  });

  it('strict param şemaları fazla alanı reddeder', () => {
    expect(BaglantiTelegramBotYazParamsSemasi.safeParse({ token: BOT }).success).toBe(true);
    expect(BaglantiTelegramBotYazParamsSemasi.safeParse({ token: BOT, ek: 1 }).success).toBe(false);
    expect(BaglantiPinAyarlaParamsSemasi.safeParse({ pin: '1234', eski: '0000' }).success).toBe(false);
    expect(BaglantiCoolifyYazParamsSemasi.safeParse({ panelId: 'meanval', tur: 'okuma', token: COOLIFY }).success).toBe(true);
    expect(BaglantiCoolifyYazParamsSemasi.safeParse({ panelId: '-x', tur: 'okuma', token: COOLIFY }).success).toBe(false);
    expect(BaglantiCoolifyYazParamsSemasi.safeParse({ panelId: 'p', tur: 'sil', token: COOLIFY }).success).toBe(false);
    for (const [, s] of Object.entries(BAGLANTI_SEMALARI)) {
      expect((s.params as z.ZodType).safeParse({ fazla: true }).success).toBe(false);
    }
  });

  it('sır silme hedefi ayrık birleşimdir', () => {
    expect(BaglantiSirSilParamsSemasi.safeParse({ hedef: { tur: 'telegram.bot' } }).success).toBe(true);
    expect(BaglantiSirSilParamsSemasi.safeParse({ hedef: { tur: 'coolify', panelId: 'a', anahtar: 'yazma' } }).success).toBe(true);
    expect(BaglantiSirSilParamsSemasi.safeParse({ hedef: { tur: 'telegram.bot', panelId: 'a' } }).success).toBe(false);
    expect(BaglantiSirSilParamsSemasi.safeParse({ hedef: { tur: 'google' } }).success).toBe(false);
  });

  it('sonuç şemaları token veya sır alanı taşımaz', () => {
    const durum = {
      telegram: {
        yapilandirma: 'etkin', bot: 'var', botAdi: 'ofis_bot', sohbet: 'var', sohbetEtiketi: '••1234', pin: 'var',
        dinleme: 'dinliyor', oturum: 'kapali',
      },
      coolify: [{ panelId: 'meanval', kurumId: 'meanval', okuma: 'var', yazma: 'yok' }],
    };
    expect(BaglantiDurumSonucuSemasi.safeParse(durum).success).toBe(true);
    expect(BaglantiDurumSonucuSemasi.safeParse({ ...durum, telegram: { ...durum.telegram, token: BOT } }).success).toBe(false);
    expect(BaglantiDurumSonucuSemasi.safeParse({ ...durum, telegram: { ...durum.telegram, sohbetEtiketi: '123456' } }).success)
      .toBe(false);
    const esleme = {
      eslemeId: ID, kod: 'AbCdEfGh_-12', botAdi: 'ofis_bot',
      derinBaglanti: 'https://t.me/ofis_bot?start=AbCdEfGh_-12', sonGecerlilik: 1,
    };
    expect(BaglantiEslemeBaslatSonucuSemasi.safeParse(esleme).success).toBe(true);
    expect(BaglantiEslemeBaslatSonucuSemasi.safeParse({ ...esleme, derinBaglanti: 'https://evil.example/?start=x' }).success)
      .toBe(false);
    const sirAlanlari = /token|pin|sir|sohbetKimligi|chat/i;
    for (const [, s] of Object.entries(BAGLANTI_SEMALARI)) {
      const sonuc = s.sonuc as z.ZodObject;
      for (const alan of Object.keys(sonuc.shape)) expect(sirAlanlari.test(alan)).toBe(false);
    }
  });
});

describe('Coolify panel kimliği', () => {
  it('".yazma" ile biten panel kimliği reddedilir (yazma sırrı adıyla çakışır)', () => {
    const yaml = (id: string) => ({
      surum: 4, ofis: { ad: 'Ofis' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
      ortamlar: { coolify: [{ id, kurum: 'meanval', url: 'https://c.ornek.test', sir: `ofis.coolify.${id}` }] },
    });
    expect(OfisYamlSemasi.safeParse(yaml('ana')).error?.issues).toBeUndefined();
    expect(OfisYamlSemasi.safeParse(yaml('ana.yazma')).error?.issues.map((i) => i.message)).toContain('Panel kimliği ".yazma" ile bitemez');
  });
});
